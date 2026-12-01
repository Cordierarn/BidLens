import path from "node:path";
import { defineConfig } from "vitest/config";

// Évaluation du moteur d'analyse sur les dossiers fictifs (appels réels au modèle, payants).
// Voir docs/analysis-engine.md, section « Évaluation ».
export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "src"),
      "server-only": path.resolve(import.meta.dirname, "tests/support/server-only.ts"),
    },
  },
  test: {
    environment: "node",
    include: ["tests/benchmark/**/*.test.ts"],
    fileParallelism: false,
    testTimeout: 3_600_000,
    hookTimeout: 120_000,
  },
});
