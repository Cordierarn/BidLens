import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import demoAnalyses from "../../fixtures/demo/analyses.json";
import demoCriteria from "../../fixtures/demo/company-criteria.json";
import {
  advanceAnalysis,
  asAnon,
  asService,
  asUser,
  closePool,
  createAnalysis,
  createUser,
  sqlState,
  SQLSTATE,
  type AnalysisTarget,
} from "./support/db";

afterAll(closePool);

type TestUser = { id: string; email: string };

let alice: TestUser;
let bob: TestUser;
let aliceAnalysisIds: string[];
let bobAnalysisId: string;

const READ_ONLY_TABLES = ["analyses", "document_pages", "analysis_results", "usage_events"];
const ALL_TABLES = ["profiles", "company_criteria", ...READ_ONLY_TABLES];

async function seedAnalysisContent(analysisId: string, userId: string) {
  await asService(async (db) => {
    await db.query(
      `insert into public.document_pages (analysis_id, page_number, extracted_text, extraction_quality)
       values ($1, 1, 'Texte fictif de la page 1.', 'good'), ($1, 2, 'Texte fictif de la page 2.', 'good')`,
      [analysisId],
    );
    await db.query(
      `insert into public.usage_events (user_id, analysis_id, event_type) values ($1, $2, 'analysis_created')`,
      [userId, analysisId],
    );
  });
}

async function seedResult(analysisId: string) {
  await asService((db) =>
    db.query(
      `insert into public.analysis_results
         (analysis_id, schema_version, prompt_version, scoring_version, model_name, structured_result)
       values ($1, 'test-1', 'test-1', 'test-1', 'modele-de-test', '{"fictif": true}')`,
      [analysisId],
    ),
  );
}

beforeAll(async () => {
  alice = await createUser({ companyName: demoCriteria.company_name });
  bob = await createUser({ companyName: "Bureau d'études Fictif SAS" });

  aliceAnalysisIds = [];
  for (const demo of demoAnalyses) {
    const { id } = await createAnalysis(alice.id, {
      title: demo.title,
      filename: demo.original_filename,
    });
    await advanceAnalysis(id, demo.target_status as AnalysisTarget);
    await seedAnalysisContent(id, alice.id);
    if (demo.target_status === "completed") await seedResult(id);
    aliceAnalysisIds.push(id);
  }

  const bobAnalysis = await createAnalysis(bob.id, { title: "Dossier fictif de Bob" });
  await advanceAnalysis(bobAnalysis.id, "completed");
  await seedAnalysisContent(bobAnalysis.id, bob.id);
  await seedResult(bobAnalysis.id);
  bobAnalysisId = bobAnalysis.id;

  await asUser(alice.id, (db) =>
    db.query(
      `insert into public.company_criteria
         (user_id, expertise, certifications, technologies, excluded_sectors, geographic_scope,
          minimum_budget, maximum_budget, capacity_notes, minimum_lead_time_days)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        alice.id,
        demoCriteria.expertise,
        demoCriteria.certifications,
        demoCriteria.technologies,
        demoCriteria.excluded_sectors,
        demoCriteria.geographic_scope,
        demoCriteria.minimum_budget,
        demoCriteria.maximum_budget,
        demoCriteria.capacity_notes,
        demoCriteria.minimum_lead_time_days,
      ],
    ),
  );
  await asUser(bob.id, (db) =>
    db.query(`insert into public.company_criteria (user_id, expertise) values ($1, $2)`, [
      bob.id,
      ["Ingénierie électrique"],
    ]),
  );
});

describe("visiteur non connecté (anon)", () => {
  it.each(ALL_TABLES)("ne peut pas lire %s", async (table) => {
    expect(await sqlState(asAnon((db) => db.query(`select * from public.${table}`)))).toBe(
      SQLSTATE.insufficientPrivilege,
    );
  });

  it("ne peut pas créer d'analyse", async () => {
    const id = randomUUID();
    const state = await sqlState(
      asAnon((db) =>
        db.query(
          `insert into public.analyses (id, user_id, title, original_filename, storage_path)
           values ($1, $2, 't', 'f.pdf', $3)`,
          [id, alice.id, `${alice.id}/${id}/f.pdf`],
        ),
      ),
    );
    expect(state).toBe(SQLSTATE.insufficientPrivilege);
  });
});

describe("isolation entre deux utilisateurs", () => {
  it("un utilisateur ne voit que son propre profil", async () => {
    const { rows } = await asUser(alice.id, (db) =>
      db.query("select id, email from public.profiles"),
    );
    expect(rows).toEqual([{ id: alice.id, email: alice.email }]);
  });

  it("le profil est créé par le trigger avec le nom de société fourni à l'inscription", async () => {
    const { rows } = await asUser(alice.id, (db) =>
      db.query("select company_name from public.profiles"),
    );
    expect(rows).toEqual([{ company_name: demoCriteria.company_name }]);
  });

  it("un utilisateur ne voit que ses propres analyses", async () => {
    const { rows } = await asUser(alice.id, (db) =>
      db.query<{ id: string }>("select id from public.analyses"),
    );
    expect(rows.map((r) => r.id).sort()).toEqual([...aliceAnalysisIds].sort());
  });

  it("l'accès direct par identifiant à l'analyse d'un autre utilisateur ne renvoie rien", async () => {
    const { rows } = await asUser(alice.id, (db) =>
      db.query("select id from public.analyses where id = $1", [bobAnalysisId]),
    );
    expect(rows).toEqual([]);
  });

  it.each(["document_pages", "analysis_results"])(
    "%s : aucune ligne de l'analyse d'un autre utilisateur n'est lisible",
    async (table) => {
      const own = await asUser(bob.id, (db) =>
        db.query(`select 1 from public.${table} where analysis_id = $1`, [bobAnalysisId]),
      );
      expect(own.rowCount).toBeGreaterThan(0);

      const other = await asUser(alice.id, (db) =>
        db.query(`select 1 from public.${table} where analysis_id = $1`, [bobAnalysisId]),
      );
      expect(other.rowCount).toBe(0);

      const all = await asUser(alice.id, (db) =>
        db.query<{ analysis_id: string }>(`select analysis_id from public.${table}`),
      );
      expect(all.rows.every((r) => aliceAnalysisIds.includes(r.analysis_id))).toBe(true);
    },
  );

  it("usage_events : un utilisateur ne voit que ses propres événements", async () => {
    const { rows } = await asUser(alice.id, (db) =>
      db.query<{ user_id: string }>("select user_id from public.usage_events"),
    );
    expect(rows.length).toBe(aliceAnalysisIds.length);
    expect(rows.every((r) => r.user_id === alice.id)).toBe(true);
  });

  it("company_criteria : lecture limitée à sa propre ligne", async () => {
    const { rows } = await asUser(alice.id, (db) =>
      db.query<{ user_id: string }>("select user_id from public.company_criteria"),
    );
    expect(rows).toEqual([{ user_id: alice.id }]);
  });

  it("company_criteria : impossible de modifier ou supprimer la ligne d'un autre", async () => {
    const update = await asUser(alice.id, (db) =>
      db.query("update public.company_criteria set capacity_notes = 'piraté' where user_id = $1", [
        bob.id,
      ]),
    );
    expect(update.rowCount).toBe(0);

    const del = await asUser(alice.id, (db) =>
      db.query("delete from public.company_criteria where user_id = $1", [bob.id]),
    );
    expect(del.rowCount).toBe(0);

    const { rows } = await asService((db) =>
      db.query("select capacity_notes from public.company_criteria where user_id = $1", [bob.id]),
    );
    expect(rows).toEqual([{ capacity_notes: null }]);
  });

  it("company_criteria : impossible d'insérer une ligne pour un autre utilisateur", async () => {
    const carol = await createUser();
    const state = await sqlState(
      asUser(alice.id, (db) =>
        db.query("insert into public.company_criteria (user_id) values ($1)", [carol.id]),
      ),
    );
    expect(state).toBe(SQLSTATE.rlsViolation);
  });

  it("company_criteria : impossible de réattribuer sa ligne à un autre utilisateur", async () => {
    const carol = await createUser();
    const state = await sqlState(
      asUser(alice.id, (db) =>
        db.query("update public.company_criteria set user_id = $1 where user_id = $2", [
          carol.id,
          alice.id,
        ]),
      ),
    );
    expect(state).toBe(SQLSTATE.rlsViolation);
  });

  it("company_criteria : le propriétaire peut mettre à jour ses critères", async () => {
    const result = await asUser(alice.id, (db) =>
      db.query(
        "update public.company_criteria set minimum_lead_time_days = 21 where user_id = $1",
        [alice.id],
      ),
    );
    expect(result.rowCount).toBe(1);
  });
});

describe("écritures interdites depuis le navigateur (authenticated)", () => {
  it("ne peut pas créer d'analyse, même pour soi-même", async () => {
    const id = randomUUID();
    const state = await sqlState(
      asUser(alice.id, (db) =>
        db.query(
          `insert into public.analyses (id, user_id, title, original_filename, storage_path)
           values ($1, $2, 't', 'f.pdf', $3)`,
          [id, alice.id, `${alice.id}/${id}/f.pdf`],
        ),
      ),
    );
    expect(state).toBe(SQLSTATE.insufficientPrivilege);
  });

  it("ne peut ni modifier ni supprimer ses propres analyses directement", async () => {
    const id = aliceAnalysisIds[0];
    expect(
      await sqlState(
        asUser(alice.id, (db) =>
          db.query("update public.analyses set title = 'x' where id = $1", [id]),
        ),
      ),
    ).toBe(SQLSTATE.insufficientPrivilege);
    expect(
      await sqlState(
        asUser(alice.id, (db) => db.query("delete from public.analyses where id = $1", [id])),
      ),
    ).toBe(SQLSTATE.insufficientPrivilege);
  });

  it.each(["document_pages", "analysis_results", "usage_events"])(
    "ne peut ni insérer, ni modifier, ni supprimer dans %s",
    async (table) => {
      for (const sql of [
        `insert into public.${table} default values`,
        `update public.${table} set created_at = now()`,
        `delete from public.${table}`,
      ]) {
        expect(await sqlState(asUser(alice.id, (db) => db.query(sql)))).toBe(
          SQLSTATE.insufficientPrivilege,
        );
      }
    },
  );

  it("ne peut pas s'accorder de quota en supprimant ses événements d'usage", async () => {
    expect(
      await sqlState(
        asUser(alice.id, (db) =>
          db.query("delete from public.usage_events where user_id = $1", [alice.id]),
        ),
      ),
    ).toBe(SQLSTATE.insufficientPrivilege);
  });

  it("profiles : seul company_name est modifiable", async () => {
    const ok = await asUser(alice.id, (db) =>
      db.query("update public.profiles set company_name = 'Nouveau nom fictif' where id = $1", [
        alice.id,
      ]),
    );
    expect(ok.rowCount).toBe(1);

    expect(
      await sqlState(
        asUser(alice.id, (db) =>
          db.query("update public.profiles set email = 'autre@exemple.test' where id = $1", [
            alice.id,
          ]),
        ),
      ),
    ).toBe(SQLSTATE.insufficientPrivilege);
  });

  it("profiles : impossible de modifier le profil d'un autre, d'en créer ou d'en supprimer", async () => {
    const update = await asUser(alice.id, (db) =>
      db.query("update public.profiles set company_name = 'piraté' where id = $1", [bob.id]),
    );
    expect(update.rowCount).toBe(0);
    expect(
      await sqlState(
        asUser(alice.id, (db) =>
          db.query("insert into public.profiles (id, email) values ($1, 'x@exemple.test')", [
            randomUUID(),
          ]),
        ),
      ),
    ).toBe(SQLSTATE.insufficientPrivilege);
    expect(await sqlState(asUser(alice.id, (db) => db.query("delete from public.profiles")))).toBe(
      SQLSTATE.insufficientPrivilege,
    );
  });

  it("ne peut pas appeler les fonctions de maintenance", async () => {
    for (const fn of ["fail_stalled_analyses", "fail_expired_uploads"]) {
      expect(await sqlState(asUser(alice.id, (db) => db.query(`select public.${fn}()`)))).toBe(
        SQLSTATE.insufficientPrivilege,
      );
    }
  });
});

describe("contraintes d'intégrité", () => {
  it("le chemin de stockage doit être dans le dossier {user_id}/{analysis_id}/", async () => {
    const id = randomUUID();
    const insert = (path: string) =>
      sqlState(
        asService((db) =>
          db.query(
            `insert into public.analyses (id, user_id, title, original_filename, storage_path)
             values ($1, $2, 't', 'f.pdf', $3)`,
            [id, alice.id, path],
          ),
        ),
      );
    expect(await insert(`${bob.id}/${id}/f.pdf`)).toBe(SQLSTATE.checkViolation);
    expect(await insert(`${alice.id}/${randomUUID()}/f.pdf`)).toBe(SQLSTATE.checkViolation);
    expect(await insert(`${alice.id}/${id}/../../${bob.id}/f.pdf`)).toBe(SQLSTATE.checkViolation);
    expect(await insert(`${alice.id}/${id}/a\\b.pdf`)).toBe(SQLSTATE.checkViolation);
    expect(await insert(`/${alice.id}/${id}/f.pdf`)).toBe(SQLSTATE.checkViolation);
  });

  it("company_criteria : bornes de budget et tailles des listes", async () => {
    const update = (sql: string, params: unknown[] = []) =>
      sqlState(asUser(alice.id, (db) => db.query(sql, params)));
    expect(
      await update("update public.company_criteria set minimum_budget = 500, maximum_budget = 100"),
    ).toBe(SQLSTATE.checkViolation);
    expect(await update("update public.company_criteria set minimum_budget = -1")).toBe(
      SQLSTATE.checkViolation,
    );
    expect(
      await update("update public.company_criteria set expertise = $1", [
        Array.from({ length: 51 }, (_, i) => `compétence ${i}`),
      ]),
    ).toBe(SQLSTATE.checkViolation);
    expect(
      await update("update public.company_criteria set expertise = $1", [["x".repeat(121)]]),
    ).toBe(SQLSTATE.checkViolation);
  });

  it("error_code doit être un code stable, error_message_safe un message court sur une ligne", async () => {
    const { id } = await createAnalysis(alice.id);
    const fail = (code: string, message: string | null) =>
      sqlState(
        asService((db) =>
          db.query(
            "update public.analyses set status = 'failed', error_code = $2, error_message_safe = $3 where id = $1",
            [id, code, message],
          ),
        ),
      );
    expect(await fail("Error: connect ECONNREFUSED 10.0.0.1", null)).toBe(SQLSTATE.checkViolation);
    expect(await fail("upload_invalid", "ligne 1\nstack trace")).toBe(SQLSTATE.checkViolation);
    expect(await fail("upload_invalid", "x".repeat(301))).toBe(SQLSTATE.checkViolation);
    expect(await fail("upload_invalid", "Le fichier n'est pas exploitable.")).toBe("no_error");
  });
});
