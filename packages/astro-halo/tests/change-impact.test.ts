import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";

import {
  modulesAffectEntrypoints,
  type ModuleGraphNode,
} from "../src/dev/change-impact.ts";

function module(file: string | null): ModuleGraphNode {
  return { file, id: file, importers: new Set() };
}

test("finds transitive SSR importers that reach a fixed page", () => {
  const page = module(path.resolve("src/pages/index.astro"));
  const layout = module(path.resolve("src/layouts/Layout.astro"));
  const data = module(path.resolve("src/data/site.ts"));
  data.importers.add(layout);
  layout.importers.add(page);

  assert.equal(
    modulesAffectEntrypoints(
      [data],
      new Set([path.resolve("src/pages/index.astro")]),
    ),
    true,
  );
});

test("does not classify a disconnected client module as a page dependency", () => {
  const client = module(path.resolve("src/client/theme.ts"));
  const component = module(path.resolve("src/components/Theme.vue"));
  client.importers.add(component);

  assert.equal(
    modulesAffectEntrypoints(
      [client],
      new Set([path.resolve("src/pages/index.astro")]),
    ),
    false,
  );
});

test("handles cyclic module graphs", () => {
  const left = module(path.resolve("src/lib/left.ts"));
  const right = module(path.resolve("src/lib/right.ts"));
  left.importers.add(right);
  right.importers.add(left);

  assert.equal(
    modulesAffectEntrypoints(
      [left],
      new Set([path.resolve("src/pages/index.astro")]),
    ),
    false,
  );
});
