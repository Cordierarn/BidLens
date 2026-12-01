import { afterAll, describe, expect, it } from "vitest";
import {
  advanceAnalysis,
  asService,
  asUser,
  closePool,
  createAnalysis,
  createUser,
  sqlState,
  SQLSTATE,
} from "./support/db";

afterAll(closePool);

type Page = { page_number: number; extracted_text: string; extraction_quality: string };

const pages = (count: number, label = "Texte fictif"): Page[] =>
  Array.from({ length: count }, (_, index) => ({
    page_number: index + 1,
    extracted_text: `${label} — page ${index + 1}.`,
    extraction_quality: "good",
  }));

async function complete(
  analysisId: string,
  userId: string,
  payload: Page[],
  options: { limit?: number; locator?: string } = {},
): Promise<string> {
  const { rows } = await asService((db) =>
    db.query<{ outcome: string }>(
      "select public.complete_extraction($1, $2, $3::jsonb, $4, $5, $6) as outcome",
      [
        analysisId,
        userId,
        JSON.stringify(payload),
        options.locator ?? "page",
        "test-1",
        options.limit ?? 3,
      ],
    ),
  );
  return rows[0]?.outcome ?? "none";
}

async function readState(analysisId: string) {
  return asService(async (db) => {
    const analysis = await db.query("select * from public.analyses where id = $1", [analysisId]);
    const pageRows = await db.query<{ page_number: number; extracted_text: string }>(
      "select page_number, extracted_text from public.document_pages where analysis_id = $1 order by page_number",
      [analysisId],
    );
    const events = await db.query(
      "select 1 from public.usage_events where analysis_id = $1 and event_type = 'analysis_created'",
      [analysisId],
    );
    return { analysis: analysis.rows[0], pages: pageRows.rows, quotaEvents: events.rowCount ?? 0 };
  });
}

async function extractingAnalysis(userId: string) {
  const { id } = await createAnalysis(userId);
  await advanceAnalysis(id, "extracting");
  return id;
}

describe("complete_extraction", () => {
  it("enregistre les pages, consomme le quota et passe en extracted, en une seule transaction", async () => {
    const user = await createUser();
    const id = await extractingAnalysis(user.id);

    expect(await complete(id, user.id, pages(3), { locator: "section" })).toBe("extracted");

    const state = await readState(id);
    expect(state.analysis).toMatchObject({
      status: "extracted",
      page_count: 3,
      locator_type: "section",
      extraction_version: "test-1",
      attempt_count: 1,
    });
    expect(state.pages.map((p) => p.page_number)).toEqual([1, 2, 3]);
    expect(state.quotaEvents).toBe(1);
  });

  it("un appel répété ne modifie rien et ne consomme pas le quota une seconde fois", async () => {
    const user = await createUser();
    const id = await extractingAnalysis(user.id);
    await complete(id, user.id, pages(2));

    expect(await complete(id, user.id, pages(5, "Autre contenu"))).toBe("already_extracted");

    const state = await readState(id);
    expect(state.pages).toHaveLength(2);
    expect(state.pages[0]?.extracted_text).toContain("Texte fictif");
    expect(state.quotaEvents).toBe(1);
  });

  it("refuse une analyse qui n'est pas en cours d'extraction, sans rien écrire", async () => {
    const user = await createUser();
    for (const target of ["uploaded", "failed"] as const) {
      const { id } = await createAnalysis(user.id);
      await advanceAnalysis(id, target);
      expect(await complete(id, user.id, pages(2))).toBe("state_conflict");
      const state = await readState(id);
      expect(state.pages).toEqual([]);
      expect(state.quotaEvents).toBe(0);
    }
    const pending = await createAnalysis(user.id);
    expect(await complete(pending.id, user.id, pages(1))).toBe("state_conflict");
  });

  it("ne trouve pas l'analyse d'un autre utilisateur", async () => {
    const owner = await createUser();
    const intruder = await createUser();
    const id = await extractingAnalysis(owner.id);

    expect(await complete(id, intruder.id, pages(2))).toBe("not_found");

    const state = await readState(id);
    expect(state.analysis.status).toBe("extracting");
    expect(state.pages).toEqual([]);
  });

  it("refuse l'extraction au-delà du quota, sans enregistrer de page ni changer le statut", async () => {
    const user = await createUser();
    for (let i = 0; i < 2; i++) {
      expect(
        await complete(await extractingAnalysis(user.id), user.id, pages(1), { limit: 2 }),
      ).toBe("extracted");
    }
    const third = await extractingAnalysis(user.id);
    expect(await complete(third, user.id, pages(1), { limit: 2 })).toBe("quota_exceeded");

    const state = await readState(third);
    expect(state.analysis.status).toBe("extracting");
    expect(state.pages).toEqual([]);
    expect(state.quotaEvents).toBe(0);
  });

  it("supprimer une analyse extraite ne rend pas de quota", async () => {
    const user = await createUser();
    const first = await extractingAnalysis(user.id);
    await complete(first, user.id, pages(1), { limit: 1 });
    await asService((db) => db.query("delete from public.analyses where id = $1", [first]));

    const second = await extractingAnalysis(user.id);
    expect(await complete(second, user.id, pages(1), { limit: 1 })).toBe("quota_exceeded");
  });

  it("deux extractions simultanées ne dépassent jamais le quota", async () => {
    const user = await createUser();
    const ids = await Promise.all(Array.from({ length: 4 }, () => extractingAnalysis(user.id)));

    const outcomes = await Promise.all(
      ids.map((id) => complete(id, user.id, pages(2), { limit: 2 })),
    );

    expect(outcomes.filter((o) => o === "extracted")).toHaveLength(2);
    expect(outcomes.filter((o) => o === "quota_exceeded")).toHaveLength(2);
    const { rows } = await asUser(user.id, (db) =>
      db.query(
        "select count(*)::int as n from public.usage_events where event_type = 'analysis_created'",
      ),
    );
    expect(rows).toEqual([{ n: 2 }]);
  });

  it("deux clôtures simultanées de la même analyse n'écrivent les pages qu'une fois", async () => {
    const user = await createUser();
    const id = await extractingAnalysis(user.id);

    const outcomes = await Promise.all([
      complete(id, user.id, pages(3, "Exécutant A")),
      complete(id, user.id, pages(3, "Exécutant B")),
    ]);

    expect([...outcomes].sort()).toEqual(["already_extracted", "extracted"]);
    const state = await readState(id);
    expect(state.pages).toHaveLength(3);
    expect(new Set(state.pages.map((p) => p.extracted_text.split(" — ")[0])).size).toBe(1);
    expect(state.quotaEvents).toBe(1);
  });

  it("une relance remplace les pages sans doublon et sans reconsommer le quota", async () => {
    const user = await createUser();
    const id = await extractingAnalysis(user.id);
    await complete(id, user.id, pages(4, "Première extraction"));

    // extracted -> failed -> uploaded -> extracting (relance), puis nouvelle clôture.
    await asService(async (db) => {
      await db.query(
        "update public.analyses set status = 'failed', error_code = 'extraction_failed' where id = $1",
        [id],
      );
      await db.query("update public.analyses set status = 'uploaded' where id = $1", [id]);
      await db.query("update public.analyses set status = 'extracting' where id = $1", [id]);
    });
    expect(await complete(id, user.id, pages(2, "Seconde extraction"))).toBe("extracted");

    const state = await readState(id);
    expect(state.pages).toHaveLength(2);
    expect(state.pages.every((p) => p.extracted_text.startsWith("Seconde extraction"))).toBe(true);
    expect(state.analysis).toMatchObject({ page_count: 2, attempt_count: 2 });
    expect(state.quotaEvents).toBe(1);
  });

  it("rejette une liste vide ou une numérotation non continue, sans effet partiel", async () => {
    const user = await createUser();
    const id = await extractingAnalysis(user.id);

    expect(await sqlState(complete(id, user.id, []))).toBe(SQLSTATE.checkViolation);
    const gap = [
      pages(1)[0]!,
      { page_number: 3, extracted_text: "Page 3.", extraction_quality: "good" },
    ];
    expect(await sqlState(complete(id, user.id, gap))).toBe(SQLSTATE.checkViolation);
    const duplicate = [pages(1)[0]!, pages(1)[0]!];
    expect(await sqlState(complete(id, user.id, duplicate))).toBe("23505");

    const state = await readState(id);
    expect(state.analysis.status).toBe("extracting");
    expect(state.pages).toEqual([]);
    expect(state.quotaEvents).toBe(0);
  });

  it("n'est pas appelable depuis le navigateur", async () => {
    const user = await createUser();
    const id = await extractingAnalysis(user.id);
    const state = await sqlState(
      asUser(user.id, (db) =>
        db.query("select public.complete_extraction($1, $2, '[]'::jsonb, 'page', 'x', 3)", [
          id,
          user.id,
        ]),
      ),
    );
    expect(state).toBe(SQLSTATE.insufficientPrivilege);
  });
});
