import path from "node:path";
import { defineConfig } from "vitest/config";

// Tests d'intégration SQL (migrations, RLS, transitions) sur un PostgreSQL local.
// Nécessite TEST_DATABASE_URL — voir README.md, section « Tests ».
export default defineConfig({
  resolve: {
    alias: { "@": path.resolve(import.meta.dirname, "src") },
  },
  test: {
    environment: "node",
    include: ["tests/db/**/*.test.ts"],
    globalSetup: ["tests/db/support/global-setup.ts"],
    fileParallelism: false,
    testTimeout: 20_000,
    hookTimeout: 60_000,
  },
});
