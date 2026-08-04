# @halo-sigs/astro-halo (workspace PoC)

This workspace package proves two integration boundaries:

- Astro components render controlled Thymeleaf/Halo dialect elements.
- `astro dev` materializes fixed routes into Halo's `templates/` directory.

It targets Astro 7.1+ and exports:

```js
import haloIntegration from "@halo-sigs/astro-halo";
import {
  HaloBlock,
  HaloComment,
  HaloFooter,
  HaloTag,
  halo,
} from "@halo-sigs/astro-halo/components";
```

The PascalCase exports are the recommended editor-friendly API. The equivalent
`halo.block`, `halo.comment`, `halo.footer`, and `halo.tag` namespace members
remain available and reference the same component implementations.

```js
export default defineConfig({
  server: {
    host: "127.0.0.1",
    port: 4321,
  },
  integrations: [
    haloIntegration({
      dev: {
        materialize: true,
        output: "./templates",
        haloOrigins: ["http://localhost:8090"],
        publicOrigin: "https://astro-dev.example.com",
        timeoutMs: 5_000,
      },
    }),
  ],
});
```

`server.host` and `server.port` are Astro's real listener. `publicOrigin` is
only the browser-facing Vite origin, and `haloOrigins` is the exact CORS allow
list; port 8090 is an example rather than a package constant.

Development materialization uses the Vite 8 SSR Module Graph, bounded route
concurrency, debounce, request timeouts, cancelled stale generations, and the
official `hotUpdate`/hot-channel flow. Generated files are published with
file-level atomic renames plus a recovery manifest, so the `templates/`
directory remains stable for Docker bind mounts. Public files are reconciled at
startup and updated one file at a time afterward.

Development URLs are located with an HTML parser and patched in the original
source without reserializing Thymeleaf/Halo dialect markup. CORS accepts an
explicit list of Halo origins, while `publicOrigin` is kept separate from
Astro's native `server.host` and `server.port`. Only fixed project page routes
are materialized; Halo remains the sole runtime.

This package is intentionally `private` and exports source files directly for
workspace testing. A publishable package still needs compiled JavaScript,
declaration generation, external Astro fixtures, and real Halo Docker E2E
coverage.
