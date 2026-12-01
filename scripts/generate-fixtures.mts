/**
 * Écrit les documents fictifs de tests/support/fixtures.ts dans tests/fixtures/documents/,
 * pour les essais manuels et la recette en navigateur.
 *
 *   npm run fixtures
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DOSSIERS } from "../tests/benchmark/dataset.ts";
import { FIXTURES } from "../tests/support/fixtures.ts";
import { buildPdf } from "../tests/support/pdf-builder.ts";

const directory = path.resolve(import.meta.dirname, "../tests/fixtures/documents");
mkdirSync(directory, { recursive: true });

for (const item of FIXTURES) {
  const bytes = item.build();
  writeFileSync(path.join(directory, item.filename), bytes);
  console.log(
    `${item.filename.padEnd(36)} ${String(bytes.length).padStart(8)} octets  ${item.expected}`,
  );
}

// Dossiers fictifs du jeu d'évaluation, au format PDF (essais manuels et recette navigateur).
const benchmark = path.resolve(import.meta.dirname, "../tests/fixtures/benchmark");
mkdirSync(benchmark, { recursive: true });
for (const dossier of DOSSIERS) {
  const filename = `dossier-${dossier.id.toLowerCase()}.pdf`;
  const bytes = buildPdf(dossier.pages.map((lines) => ({ kind: "text" as const, lines })));
  writeFileSync(path.join(benchmark, filename), bytes);
  console.log(
    `${filename.padEnd(36)} ${String(bytes.length).padStart(8)} octets  ${dossier.truth.verdict}`,
  );
}
