// @ts-check
import { defineConfig } from "astro/config";

import vue from "@astrojs/vue";
import haloIntegration from "@halo-sigs/astro-halo";
import Icons from "unplugin-icons/vite";

export default defineConfig({
  base: "/themes/astro-starter",
  output: "static",
  build: {
    assets: "assets",
    format: "file",
  },
  outDir: "./templates",
  integrations: [
    haloIntegration({
      dev: {
        materialize: true,
        output: "./templates",
        haloOrigins: ["http://localhost:8090"],
        publicOrigin: "http://localhost:4321",
        timeoutMs: 5_000,
      },
    }),
    vue(),
  ],
  vite: {
    plugins: [
      Icons({
        compiler: "vue3",
      }),
    ],
  },
});
