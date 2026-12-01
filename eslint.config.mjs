import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import prettier from "eslint-config-prettier/flat";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  prettier,
  {
    rules: {
      // Les secrets serveur ne doivent jamais être lus hors du module d'environnement validé.
      "no-restricted-properties": [
        "error",
        {
          object: "process",
          property: "env",
          message: "Lire les variables via src/lib/env (validation centralisée).",
        },
      ],
    },
  },
  {
    files: ["src/lib/env/**", "tests/**", "scripts/**", "*.config.{ts,mjs,mts}"],
    rules: { "no-restricted-properties": "off" },
  },
  globalIgnores([".next/**", "out/**", "build/**", "coverage/**", "next-env.d.ts"]),
]);

export default eslintConfig;
