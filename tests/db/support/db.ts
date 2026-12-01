import { randomUUID } from "node:crypto";
import { Pool, type PoolClient } from "pg";
import { inject } from "vitest";

export type Db = Pick<PoolClient, "query">;

let pool: Pool | undefined;

export function getPool(): Pool {
  pool ??= new Pool({ connectionString: inject("testDatabaseUrl"), max: 4 });
  return pool;
}

export async function closePool(): Promise<void> {
  await pool?.end();
  pool = undefined;
}

async function inTransaction<T>(
  prepare: (client: PoolClient) => Promise<void>,
  fn: (db: Db) => Promise<T>,
): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query("begin");
    await prepare(client);
    const result = await fn(client);
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}

/** Exécute `fn` comme le ferait le navigateur d'un utilisateur connecté (rôle authenticated + JWT). */
export function asUser<T>(userId: string, fn: (db: Db) => Promise<T>): Promise<T> {
  return inTransaction(async (client) => {
    await client.query("select set_config('request.jwt.claims', $1, true)", [
      JSON.stringify({ sub: userId, role: "authenticated" }),
    ]);
    await client.query("set local role authenticated");
  }, fn);
}

/** Exécute `fn` comme un visiteur non connecté (rôle anon, sans JWT). */
export function asAnon<T>(fn: (db: Db) => Promise<T>): Promise<T> {
  return inTransaction(async (client) => {
    await client.query("set local role anon");
  }, fn);
}

/** Exécute `fn` comme le serveur applicatif (rôle service_role : contourne la RLS, pas les triggers). */
export function asService<T>(fn: (db: Db) => Promise<T>): Promise<T> {
  return inTransaction(async (client) => {
    await client.query("set local role service_role");
  }, fn);
}

/** Exécute `fn` comme le propriétaire de la base (équivalent des migrations / de l'auth Supabase). */
export function asOwner<T>(fn: (db: Db) => Promise<T>): Promise<T> {
  return inTransaction(async () => {}, fn);
}

/** Crée un utilisateur dans auth.users ; le trigger crée le profil associé. */
export async function createUser(options: { companyName?: string } = {}): Promise<{
  id: string;
  email: string;
}> {
  const id = randomUUID();
  const email = `user-${id.slice(0, 8)}@exemple.test`;
  await asOwner((db) =>
    db.query("insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)", [
      id,
      email,
      JSON.stringify(options.companyName ? { company_name: options.companyName } : {}),
    ]),
  );
  return { id, email };
}

/** Crée une analyse en `pending_upload` pour l'utilisateur, via le rôle serveur. */
export async function createAnalysis(
  userId: string,
  overrides: { title?: string; filename?: string } = {},
): Promise<{ id: string; storagePath: string }> {
  const id = randomUUID();
  // Nom unique par défaut : un compte ne peut pas avoir deux envois en attente du même fichier.
  const filename = overrides.filename ?? `dce-fictif-${id.slice(0, 8)}.pdf`;
  const storagePath = `${userId}/${id}/${filename}`;
  await asService((db) =>
    db.query(
      `insert into public.analyses (id, user_id, title, original_filename, storage_path)
       values ($1, $2, $3, $4, $5)`,
      [id, userId, overrides.title ?? "Dossier fictif", filename, storagePath],
    ),
  );
  return { id, storagePath };
}

export type AnalysisTarget =
  "uploaded" | "extracting" | "extracted" | "analyzing" | "completed" | "failed";

/** Fait avancer une analyse jusqu'au statut voulu en respectant les transitions autorisées. */
export async function advanceAnalysis(analysisId: string, target: AnalysisTarget): Promise<void> {
  await asService(async (db) => {
    await db.query(
      `update public.analyses
       set status = 'uploaded', mime_type = 'application/pdf', file_size_bytes = 120000
       where id = $1`,
      [analysisId],
    );
    if (target === "uploaded") return;
    await db.query(`update public.analyses set status = 'extracting' where id = $1`, [analysisId]);
    if (target === "extracting") return;
    if (target === "failed") {
      await db.query(
        `update public.analyses set status = 'failed', error_code = 'extraction_failed' where id = $1`,
        [analysisId],
      );
      return;
    }
    await db.query(
      `update public.analyses
       set status = 'extracted', page_count = 12, locator_type = 'page', extraction_version = 'test-1'
       where id = $1`,
      [analysisId],
    );
    if (target === "extracted") return;
    await db.query(`update public.analyses set status = 'analyzing' where id = $1`, [analysisId]);
    if (target === "analyzing") return;
    await db.query(
      `update public.analyses
       set status = 'completed', verdict = 'CLARIFY', score = 58, confidence = 'medium'
       where id = $1`,
      [analysisId],
    );
  });
}

/** Vérifie qu'une opération est refusée par PostgreSQL et renvoie le code SQLSTATE. */
export async function sqlState(operation: Promise<unknown>): Promise<string | "no_error"> {
  try {
    await operation;
    return "no_error";
  } catch (error) {
    return (error as { code?: string }).code ?? "unknown";
  }
}

export const SQLSTATE = {
  insufficientPrivilege: "42501",
  checkViolation: "23514",
  rlsViolation: "42501",
} as const;
