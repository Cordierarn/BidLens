/**
 * Écrit les documents fictifs de tests/support/fixtures.ts dans tests/fixtures/documents/,
 * pour les essais manuels et la recette en navigateur.
 *
 *   npm run fixtures
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { FIXTURES } from "../tests/support/fixtures.ts";

const directory = path.resolve(import.meta.dirname, "../tests/fixtures/documents");
mkdirSync(directory, { recursive: true });

for (const item of FIXTURES) {
  const bytes = item.build();
  writeFileSync(path.join(directory, item.filename), bytes);
  console.log(
    `${item.filename.padEnd(36)} ${String(bytes.length).padStart(8)} octets  ${item.expected}`,
  );
}
