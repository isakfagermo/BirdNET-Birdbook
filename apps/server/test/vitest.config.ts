import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    root: import.meta.dirname,
    include: ["**/*.test.ts"],
    environment: "node",
    testTimeout: 30_000,
    hookTimeout: 60_000,
    // Each file starts its own mock upstream and gateway on random ports.
    fileParallelism: true,
    pool: "forks",
  },
});
