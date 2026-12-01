import { afterAll, describe, expect, it } from "vitest";
import { asOwner, closePool } from "./support/db";

afterAll(closePool);

const USER_TABLES = [
  "profiles",
  "company_criteria",
  "analyses",
  "document_pages",
  "analysis_results",
  "usage_events",
  "analysis_jobs",
  "analysis_job_steps",
];

describe("schéma et privilèges", () => {
  it("active la RLS sur toutes les tables de données utilisateur", async () => {
    const { rows } = await asOwner((db) =>
      db.query<{ relname: string; relrowsecurity: boolean }>(
        `select c.relname, c.relrowsecurity
         from pg_class c join pg_namespace n on n.oid = c.relnamespace
         where n.nspname = 'public' and c.relkind = 'r' order by c.relname`,
      ),
    );
    expect(rows.map((r) => r.relname).sort()).toEqual([...USER_TABLES].sort());
    expect(rows.filter((r) => !r.relrowsecurity)).toEqual([]);
  });

  it("n'accorde aucun privilège de table au rôle anon", async () => {
    const { rows } = await asOwner((db) =>
      db.query(
        `select table_name, privilege_type from information_schema.role_table_grants
         where table_schema = 'public' and grantee in ('anon', 'PUBLIC')`,
      ),
    );
    expect(rows).toEqual([]);
  });

  it("limite les privilèges du rôle authenticated au strict nécessaire", async () => {
    const { rows } = await asOwner((db) =>
      db.query<{ table_name: string; privilege_type: string }>(
        `select table_name, privilege_type from information_schema.role_table_grants
         where table_schema = 'public' and grantee = 'authenticated'
         order by table_name, privilege_type`,
      ),
    );
    const byTable: Record<string, string[]> = {};
    for (const row of rows) (byTable[row.table_name] ??= []).push(row.privilege_type);
    // Droits accordés sur la table entière. Résultats, événements d'usage et jobs ne sont
    // lisibles que colonne par colonne (voir le test suivant).
    expect(byTable).toEqual({
      analyses: ["SELECT"],
      company_criteria: ["DELETE", "INSERT", "SELECT", "UPDATE"],
      document_pages: ["SELECT"],
      profiles: ["SELECT"],
    });

    const columns = await asOwner((db) =>
      db.query<{ table_name: string; column_name: string; privilege_type: string }>(
        `select table_name, column_name, privilege_type from information_schema.column_privileges
         where table_schema = 'public' and grantee = 'authenticated'
           and privilege_type <> 'SELECT'
           and table_name <> 'company_criteria'`,
      ),
    );
    expect(columns.rows).toEqual([
      { table_name: "profiles", column_name: "company_name", privilege_type: "UPDATE" },
    ]);
  });

  it("ne rend lisibles que les colonnes non sensibles des résultats, de l'usage et des jobs", async () => {
    const { rows } = await asOwner((db) =>
      db.query<{ table_name: string; column_name: string }>(
        `select table_name, column_name from information_schema.column_privileges
         where table_schema = 'public' and grantee = 'authenticated' and privilege_type = 'SELECT'
           and table_name in ('analysis_results', 'usage_events', 'analysis_jobs', 'analysis_job_steps')
         order by table_name, column_name`,
      ),
    );
    const byTable: Record<string, string[]> = {};
    for (const row of rows) (byTable[row.table_name] ??= []).push(row.column_name);

    expect(byTable.analysis_job_steps).toBeUndefined();
    expect(byTable.analysis_jobs).toEqual([
      "analysis_id",
      "created_at",
      "error_code",
      "finished_at",
      "id",
      "run_number",
      "stage",
      "started_at",
      "status",
      "user_id",
    ]);
    expect(byTable.analysis_results).toEqual([
      "analysis_id",
      "citation_stats",
      "coverage",
      "created_at",
      "model_name",
      "prompt_version",
      "schema_version",
      "score_breakdown",
      "scoring_version",
      "structured_result",
    ]);
    expect(byTable.usage_events).toEqual([
      "analysis_id",
      "attempt_number",
      "created_at",
      "event_type",
      "id",
      "outcome",
      "user_id",
    ]);
    // Coût, tokens et métriques internes ne sont jamais lisibles depuis le navigateur.
    const readable = Object.values(byTable).flat();
    for (const sensitive of [
      "metrics",
      "estimated_cost_usd",
      "input_tokens",
      "output_tokens",
      "lease_owner",
    ]) {
      expect(readable).not.toContain(sensitive);
    }
  });

  it("n'expose aucune fonction interne aux rôles anon et authenticated", async () => {
    const { rows } = await asOwner((db) =>
      db.query<{ proname: string; anon: boolean; authenticated: boolean; public: boolean }>(
        `select p.proname,
                has_function_privilege('anon', p.oid, 'execute') as anon,
                has_function_privilege('authenticated', p.oid, 'execute') as authenticated,
                exists (
                  select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
                  where a.grantee = 0 and a.privilege_type = 'EXECUTE'
                ) as public
         from pg_proc p join pg_namespace n on n.oid = p.pronamespace
         where n.nspname = 'public' order by p.proname`,
      ),
    );
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.filter((r) => r.anon || r.public).map((r) => r.proname)).toEqual([]);
    expect(rows.filter((r) => r.authenticated).map((r) => r.proname)).toEqual([
      "text_array_within_limits",
    ]);
  });

  it("déclare un bucket `documents` privé, limité en taille et en types", async () => {
    const { rows } = await asOwner((db) =>
      db.query(
        `select id, public, file_size_limit::int as file_size_limit, allowed_mime_types
         from storage.buckets`,
      ),
    );
    expect(rows).toEqual([
      {
        id: "documents",
        public: false,
        file_size_limit: 20 * 1024 * 1024,
        allowed_mime_types: [
          "application/pdf",
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        ],
      },
    ]);
  });

  it("indexe les colonnes de filtrage et les clés étrangères", async () => {
    const { rows } = await asOwner((db) =>
      db.query<{ indexname: string }>(
        `select indexname from pg_indexes where schemaname = 'public' order by indexname`,
      ),
    );
    expect(rows.map((r) => r.indexname)).toEqual(
      expect.arrayContaining([
        "analyses_user_created_idx",
        "analyses_user_status_idx",
        "analyses_status_activity_idx",
        "document_pages_unique_page",
        "usage_events_user_type_created_idx",
        "usage_events_analysis_idx",
      ]),
    );
  });
});
