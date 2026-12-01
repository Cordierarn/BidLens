import path from "node:path";
import { defineConfig } from "vitest/config";

// Tests d'intégration contre le VRAI projet Supabase (base, RLS, stockage privé).
// Nécessite .env.local complet — voir README.md, section « Tests ».
export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "src"),
      "server-only": path.resolve(import.meta.dirname, "tests/support/server-only.ts"),
    },
  },
  test: {
    environment: "node",
    include: ["tests/supabase/**/*.test.ts"],
    fileParallelism: false,
    testTimeout: 120_000,
    hookTimeout: 120_000,
  },
});
