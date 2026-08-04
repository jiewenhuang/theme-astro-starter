import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";

import { fixedPagePathname } from "../src/dev/materializer.ts";

test("maps fixed Astro page files to Halo template pathnames", () => {
  assert.equal(fixedPagePathname("index.astro"), "/");
  assert.equal(fixedPagePathname("post.astro"), "/post");
  assert.equal(fixedPagePathname(path.join("docs", "index.astro")), "/docs");
  assert.equal(
    fixedPagePathname(path.join("docs", "getting-started.mdx")),
    "/docs/getting-started",
  );
});

test("ignores dynamic, private and endpoint page files", () => {
  assert.equal(fixedPagePathname("[slug].astro"), null);
  assert.equal(fixedPagePathname(path.join("posts", "[...page].astro")), null);
  assert.equal(fixedPagePathname("_partial.astro"), null);
  assert.equal(fixedPagePathname(path.join("_private", "index.astro")), null);
  assert.equal(fixedPagePathname("api.ts"), null);
});
