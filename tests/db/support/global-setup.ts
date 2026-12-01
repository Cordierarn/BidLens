import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { Client } from "pg";
import type { TestProject } from "vitest/node";

const MIGRATIONS_DIR = path.resolve(import.meta.dirname, "../../../supabase/migrations");
const SHIM_PATH = path.resolve(import.meta.dirname, "supabase-shim.sql");

/**
 * Crée une base jetable, y applique le shim Supabase puis toutes les migrations du dépôt,
 * et la supprime en fin d'exécution.
 */
export default async function setup(project: TestProject) {
  const adminUrl = process.env.TEST_DATABASE_URL;
  if (!adminUrl) {
    throw new Error(
      "TEST_DATABASE_URL est requis pour `npm run test:db` (connexion superutilisateur à un " +
        "PostgreSQL local de test). Voir README.md, section « Tests ».",
    );
  }

  const dbName = `bidlens_test_${randomBytes(6).toString("hex")}`;
  const admin = new Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`create database ${dbName}`);

  const testUrl = new URL(adminUrl);
  testUrl.pathname = `/${dbName}`;

  try {
    const db = new Client({ connectionString: testUrl.toString() });
    await db.connect();
    try {
      await db.query(readFileSync(SHIM_PATH, "utf8"));
      const migrations = readdirSync(MIGRATIONS_DIR)
        .filter((file) => file.endsWith(".sql"))
        .sort();
      for (const file of migrations) {
        try {
          await db.query(readFileSync(path.join(MIGRATIONS_DIR, file), "utf8"));
        } catch (error) {
          throw new Error(`Échec de la migration ${file}: ${(error as Error).message}`);
        }
      }
    } finally {
      await db.end();
    }
  } catch (error) {
    await admin.query(`drop database if exists ${dbName} with (force)`);
    await admin.end();
    throw error;
  }

  project.provide("testDatabaseUrl", testUrl.toString());

  return async () => {
    await admin.query(`drop database if exists ${dbName} with (force)`);
    await admin.end();
  };
}

declare module "vitest" {
  export interface ProvidedContext {
    testDatabaseUrl: string;
  }
}
