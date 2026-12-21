// Bundles the gateway (and the shared package) into a single ESM file.
import { build } from "esbuild";

await build({
  entryPoints: ["src/index.ts"],
  outfile: "dist/index.js",
  bundle: true,
  platform: "node",
  target: "node22",
  format: "esm",
  sourcemap: true,
  legalComments: "none",
  // Fastify and friends resolve some modules dynamically; keep node_modules external
  // except our own workspace package.
  packages: "external",
  alias: { "@companion/shared": "../../packages/shared/src/index.ts" },
  banner: {
    js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);",
  },
});
console.log("built dist/index.js");
