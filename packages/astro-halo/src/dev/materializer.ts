import { promises as fs } from "node:fs";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type {
  AstroConfig,
  AstroIntegrationLogger,
  IntegrationResolvedRoute,
} from "astro";
import type { HotUpdateOptions, Plugin, ViteDevServer } from "vite";

import { modulesAffectEntrypoints } from "./change-impact.ts";
import { absolutizeDevUrls, findRelativeDevUrls } from "./dev-assets.ts";
import {
  AtomicFilePublisher,
  DEV_MARKER,
  JOURNAL_FILENAME,
  MANIFEST_FILENAME,
  type PublishContent,
  type PublishStats,
} from "./publisher.ts";

const PAGE_EXTENSIONS = new Set([".astro", ".html", ".md", ".mdx"]);
const CLIENT_STYLE_EXTENSIONS = new Set([
  ".css",
  ".less",
  ".pcss",
  ".postcss",
  ".sass",
  ".scss",
  ".styl",
  ".stylus",
]);

export interface MaterializerOptions {
  debounceMs: number;
  output: string;
  publicOrigin?: string;
  timeoutMs: number;
}

interface FixedRoute {
  entrypoint: string;
  pathname: string;
}

interface GenerationBatch {
  publicChanges: Map<string, HotUpdateOptions["type"]>;
  reason: string;
  reconcilePublic: boolean;
  reload: boolean;
  routeStructureChanged: boolean;
  templates: boolean;
}

interface GenerationResult {
  publicStats?: PublishStats;
  templateStats?: PublishStats;
}

function isPathInside(parent: string, child: string): boolean {
  const relative = path.relative(parent, child);
  return (
    relative === "" ||
    (!relative.startsWith("..") && !path.isAbsolute(relative))
  );
}

function joinUrlPath(...parts: string[]): string {
  const joined = parts
    .filter(Boolean)
    .map((part) => part.replace(/^\/+|\/+$/g, ""))
    .filter(Boolean)
    .join("/");
  return `/${joined}`;
}

function routeOutputPath(pathname: string): string {
  if (pathname === "/") {
    return "index.html";
  }

  const normalized = pathname.replace(/^\/+|\/+$/g, "");
  if (!normalized || normalized.includes("..")) {
    throw new TypeError(`Unsafe fixed route pathname "${pathname}".`);
  }

  return `${normalized}.html`;
}

function addDevMarker(html: string): string {
  if (/<!doctype html>/i.test(html)) {
    return html.replace(
      /<!doctype html>/i,
      (doctype) => `${doctype}\n${DEV_MARKER}`,
    );
  }
  return `${DEV_MARKER}\n${html}`;
}

function isMissingFileError(error: unknown): boolean {
  return (
    error instanceof Error &&
    "code" in error &&
    (error.code === "ENOENT" || error.code === "ENOTDIR")
  );
}

async function pathExists(target: string): Promise<boolean> {
  try {
    await fs.access(target);
    return true;
  } catch (error) {
    if (isMissingFileError(error)) {
      return false;
    }
    throw error;
  }
}

function normalizeEntrypoint(rootPath: string, entrypoint: string): string {
  const withoutQuery = entrypoint.split(/[?#]/, 1)[0];
  if (withoutQuery.startsWith("file:")) {
    return path.normalize(fileURLToPath(withoutQuery));
  }
  return path.normalize(
    path.isAbsolute(withoutQuery)
      ? withoutQuery
      : path.resolve(rootPath, withoutQuery),
  );
}

export function fixedPagePathname(relativeFile: string): string | null {
  const extension = path.extname(relativeFile);
  if (!PAGE_EXTENSIONS.has(extension)) {
    return null;
  }

  const withoutExtension = relativeFile.slice(0, -extension.length);
  const segments = withoutExtension.split(path.sep);
  if (
    segments.some(
      (segment) =>
        segment.startsWith("_") ||
        segment.includes("[") ||
        segment.includes("]"),
    )
  ) {
    return null;
  }
  if (segments.at(-1)?.toLowerCase() === "index") {
    segments.pop();
  }
  return segments.length === 0 ? "/" : `/${segments.join("/")}`;
}

function formatStats(label: string, stats: PublishStats | undefined): string {
  if (!stats) {
    return "";
  }
  return `, ${label} ${stats.written} written/${stats.deleted} deleted/${stats.unchanged} unchanged`;
}

function hasPublishedChanges(stats: PublishStats | undefined): boolean {
  return Boolean(stats && (stats.written > 0 || stats.deleted > 0));
}

export class TemplateMaterializer {
  private readonly options: MaterializerOptions;
  private config?: AstroConfig;
  private logger?: AstroIntegrationLogger;
  private server?: ViteDevServer;
  private publisher?: AtomicFilePublisher;
  private routes: FixedRoute[] = [];
  private routeEntrypoints = new Set<string>();
  private outputPath = "";
  private pagesPath = "";
  private publicPath = "";
  private rootPath = "";
  private srcPath = "";
  private internalOrigin = "";
  private generation = 0;
  private debounceTimer?: ReturnType<typeof setTimeout>;
  private activeAbort?: AbortController;
  private currentTask: Promise<void> = Promise.resolve();
  private closing = false;
  private seenHotUpdates = new Set<string>();
  private pendingTemplates = false;
  private pendingReconcilePublic = false;
  private pendingRouteStructureChanged = false;
  private pendingPublicChanges = new Map<string, HotUpdateOptions["type"]>();
  private pendingReasons = new Set<string>();

  constructor(options: MaterializerOptions) {
    this.options = options;
  }

  configure(config: AstroConfig): void {
    this.config = config;
    this.rootPath = fileURLToPath(config.root);
    this.srcPath = fileURLToPath(config.srcDir);
    this.pagesPath = path.join(this.srcPath, "pages");
    this.publicPath = fileURLToPath(config.publicDir);
    this.outputPath = path.resolve(this.rootPath, this.options.output);

    if (
      this.outputPath === this.rootPath ||
      isPathInside(this.srcPath, this.outputPath) ||
      isPathInside(this.publicPath, this.outputPath) ||
      !isPathInside(this.rootPath, this.outputPath)
    ) {
      throw new TypeError(
        `astro-halo dev.output must be a generated directory inside the project root. Received "${this.outputPath}".`,
      );
    }

    this.publisher = new AtomicFilePublisher(this.outputPath);
    this.updateRouteEntrypoints();
  }

  setRoutes(routes: IntegrationResolvedRoute[]): void {
    this.routes = routes
      .filter(
        (route): route is IntegrationResolvedRoute & { pathname: string } =>
          route.type === "page" &&
          route.origin === "project" &&
          typeof route.pathname === "string" &&
          !route.redirect,
      )
      .map((route) => ({
        entrypoint: route.entrypoint,
        pathname: route.pathname,
      }))
      .sort((left, right) => left.pathname.localeCompare(right.pathname));
    this.updateRouteEntrypoints();
  }

  attachServer(server: ViteDevServer, logger: AstroIntegrationLogger): void {
    this.server = server;
    this.logger = logger;
  }

  createVitePlugin(): Plugin {
    const materializer = this;

    return {
      name: "astro-halo:materializer",
      enforce: "pre",
      hotUpdate: {
        order: "pre",
        handler(options: HotUpdateOptions) {
          if (materializer.handleHotUpdate(options)) {
            // Vite 8's public hook contract: suppress the default update until
            // the generated Halo files have been published successfully.
            return [];
          }
        },
      },
    };
  }

  async start(
    address: AddressInfo,
    logger: AstroIntegrationLogger,
  ): Promise<void> {
    this.logger = logger;
    const host =
      address.address === "::" || address.address === "0.0.0.0"
        ? "127.0.0.1"
        : address.address;
    const formattedHost = host.includes(":") ? `[${host}]` : host;
    this.internalOrigin = `http://${formattedHost}:${address.port}`;

    const generation = ++this.generation;
    const startup: GenerationBatch = {
      publicChanges: new Map(),
      reason: "startup",
      reconcilePublic: true,
      reload: false,
      routeStructureChanged: true,
      templates: true,
    };
    this.currentTask = this.runGeneration(generation, startup);
    await this.currentTask;
  }

  async close(): Promise<void> {
    this.closing = true;
    this.generation += 1;
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
      this.debounceTimer = undefined;
    }
    this.activeAbort?.abort();
    await this.currentTask.catch(() => undefined);
    this.server = undefined;
  }

  private handleHotUpdate(options: HotUpdateOptions): boolean {
    if (!this.rootPath || !this.outputPath || this.closing) {
      return false;
    }
    const file = path.resolve(options.file);
    if (isPathInside(this.outputPath, file)) {
      return false;
    }

    const key = `${options.timestamp}:${options.type}:${file}`;
    if (isPathInside(this.publicPath, file)) {
      if (this.rememberHotUpdate(key)) {
        this.pendingPublicChanges.set(file, options.type);
        this.pendingReasons.add(
          `public:${options.type}:${path.relative(this.publicPath, file)}`,
        );
        this.schedule();
      }
      return true;
    }

    const routeStructureChanged =
      isPathInside(this.pagesPath, file) && options.type !== "update";
    if (!this.affectsFixedRoutes(file, options.server)) {
      return false;
    }

    if (this.rememberHotUpdate(key)) {
      this.pendingTemplates = true;
      this.pendingRouteStructureChanged ||= routeStructureChanged;
      this.pendingReasons.add(
        `${options.type}:${path.relative(this.rootPath, file)}`,
      );
      this.schedule();
    }
    return true;
  }

  private rememberHotUpdate(key: string): boolean {
    if (this.seenHotUpdates.has(key)) {
      return false;
    }
    if (this.seenHotUpdates.size >= 512) {
      this.seenHotUpdates.clear();
    }
    this.seenHotUpdates.add(key);
    return true;
  }

  private affectsFixedRoutes(file: string, server: ViteDevServer): boolean {
    if (isPathInside(this.pagesPath, file)) {
      return true;
    }
    if (!isPathInside(this.srcPath, file)) {
      return false;
    }
    if (CLIENT_STYLE_EXTENSIONS.has(path.extname(file).toLowerCase())) {
      return false;
    }

    const ssrModules =
      server.environments.ssr?.moduleGraph.getModulesByFile(file);
    if (ssrModules && ssrModules.size > 0) {
      return modulesAffectEntrypoints(ssrModules, this.routeEntrypoints);
    }

    const clientModules =
      server.environments.client?.moduleGraph.getModulesByFile(file);
    if (clientModules && clientModules.size > 0) {
      return false;
    }

    // New or not-yet-loaded source modules have no graph entry. A conservative
    // full materialization is safer than leaving Halo with stale HTML.
    return true;
  }

  private schedule(): void {
    if (this.closing) {
      return;
    }

    this.generation += 1;
    this.activeAbort?.abort();
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer);
    }

    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = undefined;
      this.currentTask = this.currentTask
        .catch(() => undefined)
        .then(async () => {
          if (this.closing || !this.hasPendingWork()) {
            return;
          }
          const generation = this.generation;
          const batch = this.takePendingBatch();
          await this.runGeneration(generation, batch);
        });
    }, this.options.debounceMs);
  }

  private hasPendingWork(): boolean {
    return (
      this.pendingTemplates ||
      this.pendingReconcilePublic ||
      this.pendingPublicChanges.size > 0
    );
  }

  private takePendingBatch(): GenerationBatch {
    const batch: GenerationBatch = {
      publicChanges: new Map(this.pendingPublicChanges),
      reason: [...this.pendingReasons].join(", "),
      reconcilePublic: this.pendingReconcilePublic,
      reload: true,
      routeStructureChanged: this.pendingRouteStructureChanged,
      templates: this.pendingTemplates,
    };
    this.pendingTemplates = false;
    this.pendingReconcilePublic = false;
    this.pendingRouteStructureChanged = false;
    this.pendingPublicChanges.clear();
    this.pendingReasons.clear();
    return batch;
  }

  private restoreBatch(batch: GenerationBatch): void {
    if (this.closing) {
      return;
    }
    this.pendingTemplates ||= batch.templates;
    this.pendingReconcilePublic ||= batch.reconcilePublic;
    this.pendingRouteStructureChanged ||= batch.routeStructureChanged;
    for (const [file, type] of batch.publicChanges) {
      if (!this.pendingPublicChanges.has(file)) {
        this.pendingPublicChanges.set(file, type);
      }
    }
    if (batch.reason) {
      this.pendingReasons.add(batch.reason);
    }
  }

  private async runGeneration(
    generation: number,
    batch: GenerationBatch,
  ): Promise<void> {
    if (this.closing || generation !== this.generation) {
      this.restoreBatch(batch);
      return;
    }

    const startedAt = performance.now();
    this.activeAbort?.abort();
    const abortController = new AbortController();
    this.activeAbort = abortController;

    try {
      const result = await this.materializeBatch(batch, abortController.signal);
      if (generation !== this.generation || this.closing) {
        this.restoreBatch(batch);
        return;
      }

      const elapsed = Math.round(performance.now() - startedAt);
      this.logger?.info(
        `Updated Halo templates in ${elapsed}ms (${batch.reason || "change"}${formatStats("templates", result.templateStats)}${formatStats("public", result.publicStats)}).`,
      );
      if (
        batch.reload &&
        (batch.templates || hasPublishedChanges(result.publicStats))
      ) {
        this.server?.hot.send({ type: "full-reload", path: "*" });
      }
    } catch (error) {
      if (
        abortController.signal.aborted ||
        generation !== this.generation ||
        this.closing
      ) {
        this.restoreBatch(batch);
        return;
      }
      const message =
        error instanceof Error ? (error.stack ?? error.message) : String(error);
      this.logger?.error(
        `Template materialization failed; keeping the previous Halo files:\n${message}`,
      );
      // Deliberately do not reload. Halo keeps serving the last complete files.
    } finally {
      if (this.activeAbort === abortController) {
        this.activeAbort = undefined;
      }
    }
  }

  private async materializeBatch(
    batch: GenerationBatch,
    signal: AbortSignal,
  ): Promise<GenerationResult> {
    if (
      !this.config ||
      !this.server ||
      !this.internalOrigin ||
      !this.publisher
    ) {
      throw new Error(
        "Astro dev server is not ready for template materialization.",
      );
    }

    await this.publisher.initialize();
    if (batch.routeStructureChanged) {
      await this.refreshFixedRoutes();
    }
    if (batch.templates && this.routes.length === 0) {
      throw new Error("No fixed Astro page routes were found.");
    }

    const publicSnapshot = batch.reconcilePublic
      ? await this.collectPublicSnapshot()
      : undefined;
    const publicPatch =
      !batch.reconcilePublic && batch.publicChanges.size > 0
        ? await this.collectPublicPatch(batch.publicChanges)
        : undefined;
    const templateSnapshot = batch.templates
      ? await this.collectTemplateSnapshot(signal)
      : undefined;

    if (templateSnapshot) {
      const publicFiles = publicSnapshot ?? publicPatch;
      if (publicFiles) {
        for (const [file, content] of publicFiles) {
          if (content !== null && templateSnapshot.has(file)) {
            throw new Error(
              `Public file "${file}" conflicts with a generated Halo template.`,
            );
          }
        }
      }
    }

    if (signal.aborted) {
      throw signal.reason;
    }

    const result: GenerationResult = {};
    if (publicSnapshot) {
      result.publicStats = await this.publisher.publishSnapshot(
        "public",
        publicSnapshot,
      );
    } else if (publicPatch) {
      result.publicStats = await this.publisher.publishPatch(
        "public",
        publicPatch,
      );
    }

    if (signal.aborted) {
      throw signal.reason;
    }
    if (templateSnapshot) {
      result.templateStats = await this.publisher.publishSnapshot(
        "template",
        templateSnapshot,
      );
    }
    return result;
  }

  private async collectTemplateSnapshot(
    signal: AbortSignal,
  ): Promise<Map<string, PublishContent>> {
    const rendered = await this.renderRoutes(signal);
    const files = new Map<string, PublishContent>();
    for (const result of rendered) {
      const output = routeOutputPath(result.pathname);
      if (files.has(output)) {
        throw new Error(
          `Multiple fixed Astro routes map to the Halo template "${output}".`,
        );
      }
      const html = addDevMarker(result.html);
      this.validateHtmlContent(output, html, true);
      files.set(output, html);
    }
    return files;
  }

  private async collectPublicSnapshot(): Promise<Map<string, PublishContent>> {
    const files = new Map<string, PublishContent>();
    if (!(await pathExists(this.publicPath))) {
      return files;
    }

    for (const absolute of await this.walkFiles(this.publicPath)) {
      const relative = path
        .relative(this.publicPath, absolute)
        .replaceAll(path.sep, "/");
      const content = await fs.readFile(absolute);
      this.validatePublicHtml(relative, content);
      files.set(relative, content);
    }
    return files;
  }

  private async collectPublicPatch(
    changes: ReadonlyMap<string, HotUpdateOptions["type"]>,
  ): Promise<Map<string, PublishContent | null>> {
    const patch = new Map<string, PublishContent | null>();
    for (const [absolute, type] of changes) {
      const relative = path
        .relative(this.publicPath, absolute)
        .replaceAll(path.sep, "/");
      if (type === "delete" || !(await pathExists(absolute))) {
        patch.set(relative, null);
        continue;
      }

      const stat = await fs.lstat(absolute);
      if (!stat.isFile()) {
        continue;
      }
      const content = await fs.readFile(absolute);
      this.validatePublicHtml(relative, content);
      patch.set(relative, content);
    }
    return patch;
  }

  private validatePublicHtml(file: string, content: Uint8Array): void {
    if (!file.endsWith(".html")) {
      return;
    }
    this.validateHtmlContent(file, Buffer.from(content).toString("utf8"), true);
  }

  private async renderRoutes(
    signal: AbortSignal,
  ): Promise<Array<{ pathname: string; html: string }>> {
    const results = new Array<{ pathname: string; html: string }>(
      this.routes.length,
    );
    let nextIndex = 0;
    let firstError: unknown;
    const failed = new AbortController();
    const workerSignal = AbortSignal.any([signal, failed.signal]);
    const workerCount = Math.min(4, this.routes.length);

    const worker = async () => {
      try {
        while (nextIndex < this.routes.length) {
          const index = nextIndex++;
          const route = this.routes[index];
          results[index] = {
            html: await this.renderRoute(route, workerSignal),
            pathname: route.pathname,
          };
        }
      } catch (error) {
        firstError ??= error;
        failed.abort(error);
        throw error;
      }
    };

    await Promise.allSettled(
      Array.from({ length: workerCount }, () => worker()),
    );
    if (firstError !== undefined) {
      throw firstError;
    }
    return results;
  }

  private async renderRoute(
    route: FixedRoute,
    signal: AbortSignal,
  ): Promise<string> {
    const requestPath = joinUrlPath(this.config?.base ?? "/", route.pathname);
    const requestUrl = new URL(requestPath, this.internalOrigin);
    const timeout = new AbortController();
    const timer = setTimeout(() => timeout.abort(), this.options.timeoutMs);

    try {
      const response = await fetch(requestUrl, {
        headers: { accept: "text/html" },
        signal: AbortSignal.any([signal, timeout.signal]),
      });
      if (!response.ok) {
        throw new Error(
          `Failed to render ${route.entrypoint} at ${requestUrl}: ${response.status} ${response.statusText}`,
        );
      }
      const renderedHtml = await response.text();
      return absolutizeDevUrls(
        renderedHtml,
        this.options.publicOrigin ?? this.internalOrigin,
        this.config?.base,
      );
    } catch (error) {
      if (timeout.signal.aborted && !signal.aborted) {
        throw new Error(
          `Timed out after ${this.options.timeoutMs}ms while rendering ${route.entrypoint} at ${requestUrl}.`,
          { cause: error },
        );
      }
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  private async refreshFixedRoutes(): Promise<void> {
    if (!(await pathExists(this.pagesPath))) {
      this.routes = this.routes.filter(
        (route) =>
          !isPathInside(
            this.pagesPath,
            normalizeEntrypoint(this.rootPath, route.entrypoint),
          ),
      );
      this.updateRouteEntrypoints();
      return;
    }

    const existingByEntrypoint = new Map(
      this.routes.map((route) => [
        normalizeEntrypoint(this.rootPath, route.entrypoint),
        route,
      ]),
    );
    const refreshed: FixedRoute[] = this.routes.filter(
      (route) =>
        !isPathInside(
          this.pagesPath,
          normalizeEntrypoint(this.rootPath, route.entrypoint),
        ),
    );

    for (const absolute of await this.walkFiles(this.pagesPath)) {
      const relative = path.relative(this.pagesPath, absolute);
      const pathname = fixedPagePathname(relative);
      if (pathname === null) {
        continue;
      }
      const normalized = path.normalize(absolute);
      const existing = existingByEntrypoint.get(normalized);
      refreshed.push(
        existing ?? {
          entrypoint: path
            .relative(this.rootPath, absolute)
            .replaceAll(path.sep, "/"),
          pathname,
        },
      );
    }

    const previousCount = this.routes.length;
    this.routes = refreshed.sort((left, right) =>
      left.pathname.localeCompare(right.pathname),
    );
    this.updateRouteEntrypoints();
    if (previousCount !== this.routes.length) {
      this.logger?.info(
        `Refreshed fixed Astro routes: ${previousCount} -> ${this.routes.length}.`,
      );
    }
  }

  private updateRouteEntrypoints(): void {
    if (!this.rootPath) {
      return;
    }
    this.routeEntrypoints = new Set(
      this.routes.map((route) =>
        normalizeEntrypoint(this.rootPath, route.entrypoint),
      ),
    );
  }

  private async walkFiles(directory: string): Promise<string[]> {
    const files: string[] = [];
    const entries = await fs.readdir(directory, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isSymbolicLink()) {
        continue;
      }
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        files.push(...(await this.walkFiles(absolute)));
      } else if (entry.isFile()) {
        files.push(absolute);
      }
    }
    return files;
  }

  async validateBuildOutput(directory: URL): Promise<void> {
    const output = fileURLToPath(directory);
    for (const file of await this.walkFiles(output)) {
      const relative = path.relative(output, file).replaceAll(path.sep, "/");
      if (relative === MANIFEST_FILENAME || relative === JOURNAL_FILENAME) {
        throw new Error(
          `Production output contains development state file "${relative}".`,
        );
      }
      if (!relative.endsWith(".html")) {
        continue;
      }
      const html = await fs.readFile(file, "utf8");
      this.validateHtmlContent(relative, html, false);
    }
  }

  private validateHtmlContent(
    file: string,
    html: string,
    development: boolean,
  ): void {
    if (/<(?:th|halo)\s+:[A-Za-z]/.test(html)) {
      throw new Error(`Broken dialect tag found in ${file}.`);
    }

    if (development) {
      const unresolvedDevUrls = findRelativeDevUrls(html, this.config?.base);
      if (unresolvedDevUrls.length > 0) {
        throw new Error(
          `Development template ${file} contains relative Vite URL "${unresolvedDevUrls[0]}".`,
        );
      }
      return;
    }

    const forbidden = [
      DEV_MARKER,
      "/@vite/client",
      MANIFEST_FILENAME,
      JOURNAL_FILENAME,
      this.options.publicOrigin,
    ].filter((value): value is string => Boolean(value));
    const match = forbidden.find((value) => html.includes(value));
    if (match) {
      throw new Error(`Production template ${file} contains "${match}".`);
    }
  }
}
