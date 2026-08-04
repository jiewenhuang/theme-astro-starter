import path from "node:path";

export interface ModuleGraphNode {
  file: string | null;
  id: string | null;
  importers: Set<ModuleGraphNode>;
}

function normalizeModulePath(file: string): string {
  return path.normalize(file.split(/[?#]/, 1)[0]);
}

function matchesEntrypoint(
  module: ModuleGraphNode,
  entrypoints: ReadonlySet<string>,
): boolean {
  if (module.file && entrypoints.has(normalizeModulePath(module.file))) {
    return true;
  }
  if (module.id && entrypoints.has(normalizeModulePath(module.id))) {
    return true;
  }
  return false;
}

export function modulesAffectEntrypoints(
  modules: Iterable<ModuleGraphNode>,
  entrypoints: ReadonlySet<string>,
): boolean {
  const pending = [...modules];
  const visited = new Set<ModuleGraphNode>();

  while (pending.length > 0) {
    const module = pending.pop();
    if (!module || visited.has(module)) {
      continue;
    }
    visited.add(module);

    if (matchesEntrypoint(module, entrypoints)) {
      return true;
    }
    pending.push(...module.importers);
  }

  return false;
}
