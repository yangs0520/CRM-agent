import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const src = (pkg: string) => fileURLToPath(new URL(`./packages/${pkg}/src/index.ts`, import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      "@crm/contracts": src("contracts"),
      "@crm/encoding": src("encoding"),
    },
  },
  test: {
    include: ["packages/*/test/**/*.test.ts"],
    testTimeout: 20_000,
    // starting PGlite (in-process PostgreSQL + pgvector) can take several seconds when test files run in parallel
    hookTimeout: 60_000,
  },
});
