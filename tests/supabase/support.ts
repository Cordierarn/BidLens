import { randomBytes } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { AnalysisDeps, AnalysisLimits, UploadInstructions } from "@/lib/analyses/service";
import { SupabaseAnalysisStore } from "@/lib/analyses/store";
import { SupabaseDocumentStorage } from "@/lib/documents/storage";

/**
 * Outillage des tests d'intégration contre le VRAI projet Supabase.
 * Les comptes créés utilisent le domaine @bidlens-recette.test et sont supprimés en fin de test.
 */

function required(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(
      `${name} est requis pour \`npm run test:supabase\` (fichier .env.local complet). Voir README.md.`,
    );
  }
  return value;
}

export const SUPABASE_URL = required("NEXT_PUBLIC_SUPABASE_URL");
export const PUBLISHABLE_KEY = required("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY");
const SECRET_KEY = required("SUPABASE_SECRET_KEY");
export const BUCKET = "documents";

const NO_SESSION = { auth: { persistSession: false, autoRefreshToken: false } };

export const admin = createClient(SUPABASE_URL, SECRET_KEY, NO_SESSION);

export const LIMITS: AnalysisLimits = {
  maxUploadBytes: 20 * 1024 * 1024,
  freeAnalysesPerAccount: 3,
  maxInFlightAnalyses: 50,
  maxCreationsPerHour: 500,
  processingStallTimeoutMs: 15 * 60 * 1000,
  pendingUploadTimeoutMs: 2 * 60 * 60 * 1000,
};

/** Dépendances RÉELLES du service : base et stockage du projet Supabase. */
export function realDeps(overrides: Partial<AnalysisDeps> = {}): AnalysisDeps {
  return {
    store: new SupabaseAnalysisStore(admin),
    storage: new SupabaseDocumentStorage(admin, BUCKET),
    limits: { ...LIMITS },
    ...overrides,
  };
}

export type TestUser = { id: string; email: string; client: SupabaseClient };

const createdUsers: string[] = [];

/** Crée un compte confirmé et un client agissant comme son navigateur (clé publique + son jeton). */
export async function createTestUser(label: string): Promise<TestUser> {
  const email = `integration-${label}-${randomBytes(4).toString("hex")}@bidlens-recette.test`;
  const password = `Integration-${randomBytes(9).toString("base64url")}-1a`;
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
  });
  if (error || !data.user) throw new Error(`création du compte de test : ${error?.message}`);
  createdUsers.push(data.user.id);

  const session = await createClient(
    SUPABASE_URL,
    PUBLISHABLE_KEY,
    NO_SESSION,
  ).auth.signInWithPassword({
    email,
    password,
  });
  if (session.error || !session.data.session)
    throw new Error(`connexion du compte de test : ${session.error?.message}`);

  const client = createClient(SUPABASE_URL, PUBLISHABLE_KEY, {
    ...NO_SESSION,
    global: { headers: { Authorization: `Bearer ${session.data.session.access_token}` } },
  });
  return { id: data.user.id, email, client };
}

/**
 * Envoie un fichier exactement comme le fait le navigateur (src/lib/analyses/client.ts) :
 * requête PUT vers l'URL signée, avec la seule clé publique.
 */
export async function browserUpload(
  upload: UploadInstructions,
  bytes: Uint8Array,
): Promise<Response> {
  return fetch(upload.url, {
    method: "PUT",
    headers: {
      apikey: PUBLISHABLE_KEY,
      authorization: `Bearer ${PUBLISHABLE_KEY}`,
      "content-type": upload.contentType,
      "cache-control": "max-age=3600",
      "x-upsert": "false",
    },
    body: Buffer.from(bytes),
  });
}

export async function objectExists(path: string): Promise<boolean> {
  const folder = path.slice(0, path.lastIndexOf("/"));
  const name = path.slice(path.lastIndexOf("/") + 1);
  const { data, error } = await admin.storage.from(BUCKET).list(folder);
  if (error) throw error;
  return (data ?? []).some((entry) => entry.name === name);
}

export async function readRow(analysisId: string) {
  const { data, error } = await admin
    .from("analyses")
    .select("*")
    .eq("id", analysisId)
    .maybeSingle();
  if (error) throw error;
  return data;
}

export async function countRows(table: string, column: string, value: string): Promise<number> {
  const { count, error } = await admin
    .from(table)
    .select("*", { count: "exact", head: true })
    .eq(column, value);
  if (error || count === null) throw error ?? new Error("comptage impossible");
  return count;
}

/** Supprime tous les comptes de test et leurs fichiers. */
export async function cleanupTestUsers(): Promise<void> {
  for (const userId of createdUsers.splice(0)) {
    const { data: folders } = await admin.storage.from(BUCKET).list(userId, { limit: 1000 });
    for (const folder of folders ?? []) {
      const prefix = `${userId}/${folder.name}`;
      const { data: files } = await admin.storage.from(BUCKET).list(prefix);
      const paths = (files ?? []).map((file) => `${prefix}/${file.name}`);
      if (paths.length > 0) await admin.storage.from(BUCKET).remove(paths);
    }
    await admin.auth.admin.deleteUser(userId);
  }
}
