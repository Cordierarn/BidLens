import { afterAll, describe, expect, it } from "vitest";
import {
  advanceAnalysis,
  asOwner,
  asService,
  asUser,
  closePool,
  createAnalysis,
  createUser,
} from "./support/db";

afterAll(closePool);

async function count(table: string, where: string, params: unknown[]): Promise<number> {
  const { rows } = await asService((db) =>
    db.query<{ n: number }>(
      `select count(*)::int as n from public.${table} where ${where}`,
      params,
    ),
  );
  return rows[0]?.n ?? -1;
}

async function seedFullAnalysis(userId: string) {
  const { id } = await createAnalysis(userId);
  await advanceAnalysis(id, "completed");
  await asService(async (db) => {
    await db.query(
      `insert into public.document_pages (analysis_id, page_number, extracted_text, extraction_quality)
       values ($1, 1, 'Texte fictif.', 'good'), ($1, 2, 'Autre texte fictif.', 'partial')`,
      [id],
    );
    await db.query(
      `insert into public.analysis_results
         (analysis_id, schema_version, prompt_version, scoring_version, model_name, structured_result)
       values ($1, 'test-1', 'test-1', 'test-1', 'modele-de-test', '{"fictif": true}')`,
      [id],
    );
    await db.query(
      `insert into public.usage_events (user_id, analysis_id, event_type) values ($1, $2, 'analysis_created')`,
      [userId, id],
    );
    await db.query(
      `insert into public.usage_events
         (user_id, analysis_id, event_type, attempt_number, outcome, model_name, processing_strategy,
          call_count, input_tokens, output_tokens, duration_ms, page_count, estimated_cost_usd, pricing_version)
       values ($1, $2, 'analysis_attempt', 1, 'completed', 'modele-de-test', 'single_call',
               2, 1000, 200, 1500, 2, 0.001234, 'test-1')`,
      [userId, id],
    );
  });
  return id;
}

describe("suppression d'une analyse", () => {
  it("supprime en cascade pages et résultat, et rien d'autre", async () => {
    const user = await createUser();
    const deleted = await seedFullAnalysis(user.id);
    const kept = await seedFullAnalysis(user.id);

    await asService((db) => db.query("delete from public.analyses where id = $1", [deleted]));

    expect(await count("analyses", "id = $1", [deleted])).toBe(0);
    expect(await count("document_pages", "analysis_id = $1", [deleted])).toBe(0);
    expect(await count("analysis_results", "analysis_id = $1", [deleted])).toBe(0);

    expect(await count("analyses", "id = $1", [kept])).toBe(1);
    expect(await count("document_pages", "analysis_id = $1", [kept])).toBe(2);
    expect(await count("analysis_results", "analysis_id = $1", [kept])).toBe(1);
  });

  it("conserve les événements d'usage : supprimer un dossier ne rend pas de quota", async () => {
    const user = await createUser();
    const id = await seedFullAnalysis(user.id);
    await asService((db) => db.query("delete from public.analyses where id = $1", [id]));

    expect(await count("usage_events", "analysis_id = $1", [id])).toBe(2);
    const { rows } = await asUser(user.id, (db) =>
      db.query(
        "select count(*)::int as n from public.usage_events where event_type = 'analysis_created'",
      ),
    );
    expect(rows).toEqual([{ n: 1 }]);
  });

  it("usage_events ne peut contenir aucune donnée documentaire (colonnes techniques uniquement)", async () => {
    const { rows } = await asOwner((db) =>
      db.query<{ column_name: string; data_type: string }>(
        `select column_name, data_type from information_schema.columns
         where table_schema = 'public' and table_name = 'usage_events' order by column_name`,
      ),
    );
    expect(rows.map((r) => r.column_name)).toEqual([
      "analysis_id",
      "attempt_number",
      "batch_count",
      "cache_creation_input_tokens",
      "cache_read_input_tokens",
      "call_count",
      "created_at",
      "duration_ms",
      "error_code",
      "estimated_cost_usd",
      "event_type",
      "id",
      "input_tokens",
      "model_name",
      "outcome",
      "output_tokens",
      "page_count",
      "pricing_version",
      "processing_strategy",
      "retry_count",
      "user_id",
    ]);
    // Aucune colonne de texte libre non bornée ni JSON.
    expect(rows.filter((r) => ["json", "jsonb"].includes(r.data_type))).toEqual([]);
  });
});

describe("idempotence des événements d'usage", () => {
  it("une analyse ne consomme le quota qu'une seule fois, même si l'écriture est rejouée", async () => {
    const user = await createUser();
    const id = await seedFullAnalysis(user.id);
    const replay = asService((db) =>
      db.query(
        `insert into public.usage_events (user_id, analysis_id, event_type) values ($1, $2, 'analysis_created')`,
        [user.id, id],
      ),
    );
    await expect(replay).rejects.toMatchObject({ code: "23505" });
    expect(
      await count("usage_events", "analysis_id = $1 and event_type = 'analysis_created'", [id]),
    ).toBe(1);
  });

  it("une tentative n'est comptabilisée qu'une fois ; la suivante est acceptée", async () => {
    const user = await createUser();
    const id = await seedFullAnalysis(user.id);
    const insertAttempt = (attempt: number) =>
      asService((db) =>
        db.query(
          `insert into public.usage_events (user_id, analysis_id, event_type, attempt_number, outcome)
           values ($1, $2, 'analysis_attempt', $3, 'failed')`,
          [user.id, id, attempt],
        ),
      );
    await expect(insertAttempt(1)).rejects.toMatchObject({ code: "23505" });
    await expect(insertAttempt(2)).resolves.toBeDefined();
  });

  it("refuse un événement sans analyse ou une tentative sans numéro", async () => {
    const user = await createUser();
    const id = await seedFullAnalysis(user.id);
    await expect(
      asService((db) =>
        db.query(
          `insert into public.usage_events (user_id, event_type) values ($1, 'analysis_created')`,
          [user.id],
        ),
      ),
    ).rejects.toMatchObject({ code: "23514" });
    await expect(
      asService((db) =>
        db.query(
          `insert into public.usage_events (user_id, analysis_id, event_type) values ($1, $2, 'analysis_attempt')`,
          [user.id, id],
        ),
      ),
    ).rejects.toMatchObject({ code: "23514" });
  });
});

describe("suppression d'un compte", () => {
  it("supprime en cascade profil, critères, analyses, contenus et événements d'usage", async () => {
    const user = await createUser();
    const other = await createUser();
    const analysisId = await seedFullAnalysis(user.id);
    const otherAnalysisId = await seedFullAnalysis(other.id);
    await asUser(user.id, (db) =>
      db.query("insert into public.company_criteria (user_id) values ($1)", [user.id]),
    );

    await asOwner((db) => db.query("delete from auth.users where id = $1", [user.id]));

    expect(await count("profiles", "id = $1", [user.id])).toBe(0);
    expect(await count("company_criteria", "user_id = $1", [user.id])).toBe(0);
    expect(await count("analyses", "user_id = $1", [user.id])).toBe(0);
    expect(await count("document_pages", "analysis_id = $1", [analysisId])).toBe(0);
    expect(await count("analysis_results", "analysis_id = $1", [analysisId])).toBe(0);
    expect(await count("usage_events", "user_id = $1", [user.id])).toBe(0);

    // L'autre compte est intact.
    expect(await count("profiles", "id = $1", [other.id])).toBe(1);
    expect(await count("analyses", "id = $1", [otherAnalysisId])).toBe(1);
    expect(await count("usage_events", "user_id = $1", [other.id])).toBe(2);
  });
});

describe("synchronisation du profil", () => {
  it("répercute un changement d'adresse email de auth.users vers profiles", async () => {
    const user = await createUser();
    await asOwner((db) =>
      db.query("update auth.users set email = 'nouvelle-adresse@exemple.test' where id = $1", [
        user.id,
      ]),
    );
    const { rows } = await asUser(user.id, (db) => db.query("select email from public.profiles"));
    expect(rows).toEqual([{ email: "nouvelle-adresse@exemple.test" }]);
    await asOwner((db) => db.query("delete from auth.users where id = $1", [user.id]));
  });

  it("refuse la création d'un compte sans adresse email", async () => {
    await expect(
      asOwner((db) => db.query("insert into auth.users (email) values (null)")),
    ).rejects.toThrow(/adresse email/);
  });
});
