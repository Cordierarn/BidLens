import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ANALYSIS_JOB_STAGES,
  ANALYSIS_MAX_ATTEMPTS,
  ANALYSIS_STATUSES,
  ANALYSIS_TRANSITIONS,
  canTransition,
} from "@/lib/analysis/status";
import {
  advanceAnalysis,
  asOwner,
  asService,
  closePool,
  createAnalysis,
  createUser,
  sqlState,
  SQLSTATE,
} from "./support/db";

afterAll(closePool);

let userId: string;

beforeAll(async () => {
  userId = (await createUser()).id;
});

async function readAnalysis(id: string) {
  const { rows } = await asService((db) =>
    db.query("select * from public.analyses where id = $1", [id]),
  );
  return rows[0];
}

const setStatus = (id: string, sql: string) =>
  asService((db) => db.query(`update public.analyses set ${sql} where id = $1`, [id]));

describe("cohérence entre le code et la base", () => {
  it("la fonction SQL autorise exactement les transitions définies en TypeScript", async () => {
    for (const from of ANALYSIS_STATUSES) {
      for (const to of ANALYSIS_STATUSES) {
        const { rows } = await asOwner((db) =>
          db.query<{ allowed: boolean }>(
            "select public.is_allowed_analysis_transition($1, $2) as allowed",
            [from, to],
          ),
        );
        expect(rows[0]?.allowed, `${from} -> ${to}`).toBe(canTransition(from, to));
      }
    }
  });

  it("l'enum SQL contient exactement les statuts TypeScript", async () => {
    const { rows } = await asOwner((db) =>
      db.query<{ label: string }>(
        `select e.enumlabel as label from pg_enum e join pg_type t on t.oid = e.enumtypid
         where t.typname = 'analysis_status' order by e.enumsortorder`,
      ),
    );
    expect(rows.map((r) => r.label)).toEqual([...ANALYSIS_STATUSES]);
  });

  it("le nombre maximal de tentatives est identique en SQL et en TypeScript", async () => {
    const { rows } = await asOwner((db) =>
      db.query<{ max: number }>("select public.analysis_max_attempts() as max"),
    );
    expect(rows[0]?.max).toBe(ANALYSIS_MAX_ATTEMPTS);
  });

  it("completed est terminal et failed ne permet que les deux relances", () => {
    expect(ANALYSIS_TRANSITIONS.completed).toEqual([]);
    expect(ANALYSIS_TRANSITIONS.failed).toEqual(["uploaded", "extracted"]);
  });

  it("l'enum SQL des étapes de job contient exactement les étapes TypeScript", async () => {
    const { rows } = await asOwner((db) =>
      db.query<{ label: string }>(
        `select e.enumlabel as label from pg_enum e join pg_type t on t.oid = e.enumtypid
         where t.typname = 'analysis_job_stage' order by e.enumsortorder`,
      ),
    );
    expect(rows.map((r) => r.label)).toEqual([...ANALYSIS_JOB_STAGES]);
  });
});

describe("création", () => {
  it("une analyse naît en pending_upload, quelles que soient les valeurs fournies", async () => {
    const { id } = await createAnalysis(userId);
    const row = await readAnalysis(id);
    expect(row).toMatchObject({
      status: "pending_upload",
      attempt_count: 0,
      verdict: null,
      score: null,
      error_code: null,
      mime_type: null,
      processing_started_at: null,
      completed_at: null,
    });
  });

  it("refuse la création directe dans un autre statut", async () => {
    const state = await sqlState(
      asService((db) =>
        db.query(
          `insert into public.analyses (id, user_id, title, original_filename, storage_path, status)
           values ('11111111-1111-4111-8111-111111111111', $1, 't', 'f.pdf', $2, 'completed')`,
          [userId, `${userId}/11111111-1111-4111-8111-111111111111/f.pdf`],
        ),
      ),
    );
    expect(state).toBe(SQLSTATE.checkViolation);
  });
});

describe("transitions", () => {
  it("parcours nominal : horodatages et tentatives sont gérés par la base", async () => {
    const { id } = await createAnalysis(userId);

    await advanceAnalysis(id, "uploaded");
    expect(await readAnalysis(id)).toMatchObject({ status: "uploaded", attempt_count: 0 });

    await setStatus(id, "status = 'extracting', attempt_count = 0");
    let row = await readAnalysis(id);
    expect(row.attempt_count).toBe(1);
    expect(row.processing_started_at).toBeInstanceOf(Date);
    expect(row.processing_heartbeat_at).toBeInstanceOf(Date);

    await setStatus(
      id,
      "status = 'extracted', page_count = 8, locator_type = 'page', extraction_version = 'test-1'",
    );
    row = await readAnalysis(id);
    expect(row).toMatchObject({ status: "extracted", page_count: 8, attempt_count: 1 });
    expect(row.processing_heartbeat_at).toBeNull();

    await setStatus(id, "status = 'analyzing'");
    expect((await readAnalysis(id)).processing_heartbeat_at).toBeInstanceOf(Date);
    await setStatus(id, "status = 'completed', verdict = 'GO', score = 82, confidence = 'high'");
    row = await readAnalysis(id);
    expect(row).toMatchObject({ status: "completed", verdict: "GO", score: 82, attempt_count: 1 });
    expect(row.completed_at).toBeInstanceOf(Date);
    expect(row.failed_at).toBeNull();
  });

  it("refuse toute transition non listée, y compris pour le rôle serveur", async () => {
    for (const from of [
      "uploaded",
      "extracting",
      "extracted",
      "analyzing",
      "completed",
      "failed",
    ] as const) {
      for (const to of ANALYSIS_STATUSES) {
        if (to === from || canTransition(from, to)) continue;
        const { id } = await createAnalysis(userId);
        await advanceAnalysis(id, from);
        const state = await sqlState(
          setStatus(
            id,
            `status = '${to}', verdict = 'GO', score = 50, confidence = 'low', error_code = 'test_code',
             page_count = 3, locator_type = 'page', extraction_version = 'test-1'`,
          ),
        );
        expect(state, `${from} -> ${to}`).toBe(SQLSTATE.checkViolation);
      }
    }
  });

  it("refuse de passer en uploaded sans fichier validé", async () => {
    const { id } = await createAnalysis(userId);
    expect(await sqlState(setStatus(id, "status = 'uploaded'"))).toBe(SQLSTATE.checkViolation);
  });

  it("refuse de passer en extracted sans pages, type de repère et version d'extraction", async () => {
    const { id } = await createAnalysis(userId);
    await advanceAnalysis(id, "extracting");
    expect(await sqlState(setStatus(id, "status = 'extracted'"))).toBe(SQLSTATE.checkViolation);
    expect(
      await sqlState(setStatus(id, "status = 'extracted', page_count = 3, locator_type = 'page'")),
    ).toBe(SQLSTATE.checkViolation);
  });

  it("l'analyse IA ne peut plus démarrer directement depuis l'extraction", async () => {
    const { id } = await createAnalysis(userId);
    await advanceAnalysis(id, "extracting");
    expect(
      await sqlState(
        setStatus(
          id,
          "status = 'analyzing', page_count = 3, locator_type = 'page', extraction_version = 'test-1'",
        ),
      ),
    ).toBe(SQLSTATE.checkViolation);
  });

  it("completed exige verdict, score et confiance ; failed exige un code d'erreur", async () => {
    const { id } = await createAnalysis(userId);
    await advanceAnalysis(id, "analyzing");
    expect(await sqlState(setStatus(id, "status = 'completed'"))).toBe(SQLSTATE.checkViolation);
    expect(
      await sqlState(
        setStatus(id, "status = 'completed', verdict = 'GO', score = 120, confidence = 'high'"),
      ),
    ).toBe(SQLSTATE.checkViolation);
    expect(await sqlState(setStatus(id, "status = 'failed'"))).toBe(SQLSTATE.checkViolation);
  });

  it("un échec efface tout résultat partiel et horodate l'échec", async () => {
    const { id } = await createAnalysis(userId);
    await advanceAnalysis(id, "analyzing");
    await setStatus(
      id,
      "status = 'failed', error_code = 'analysis_failed', verdict = 'GO', score = 90, confidence = 'high'",
    );
    const row = await readAnalysis(id);
    expect(row).toMatchObject({
      status: "failed",
      error_code: "analysis_failed",
      verdict: null,
      score: null,
      confidence: null,
      completed_at: null,
    });
    expect(row.failed_at).toBeInstanceOf(Date);
  });

  it("interdit de modifier verdict, score ou erreur sans transition", async () => {
    const { id } = await createAnalysis(userId);
    await advanceAnalysis(id, "completed");
    expect(await sqlState(setStatus(id, "score = 99"))).toBe(SQLSTATE.checkViolation);
    expect(await sqlState(setStatus(id, "verdict = 'GO'"))).toBe(SQLSTATE.checkViolation);
    expect(await sqlState(setStatus(id, "attempt_count = 0"))).toBe(SQLSTATE.checkViolation);
    // Les champs descriptifs restent modifiables.
    expect(await sqlState(setStatus(id, "title = 'Titre fictif corrigé'"))).toBe("no_error");
  });

  it("interdit de modifier le propriétaire, l'identifiant ou le chemin de stockage", async () => {
    const other = await createUser();
    const { id } = await createAnalysis(userId);
    expect(
      await sqlState(
        asService((db) =>
          db.query("update public.analyses set user_id = $2 where id = $1", [id, other.id]),
        ),
      ),
    ).toBe(SQLSTATE.checkViolation);
    expect(await sqlState(setStatus(id, "storage_path = storage_path || 'x'"))).toBe(
      SQLSTATE.checkViolation,
    );
    expect(await sqlState(setStatus(id, "created_at = now() - interval '1 day'"))).toBe(
      SQLSTATE.checkViolation,
    );
  });
});

describe("relance", () => {
  it("une analyse échouée repart en uploaded, erreur effacée, tentatives conservées", async () => {
    const { id } = await createAnalysis(userId);
    await advanceAnalysis(id, "failed");
    expect(await readAnalysis(id)).toMatchObject({ status: "failed", attempt_count: 1 });

    await setStatus(id, "status = 'uploaded'");
    expect(await readAnalysis(id)).toMatchObject({
      status: "uploaded",
      attempt_count: 1,
      error_code: null,
      error_message_safe: null,
      failed_at: null,
      processing_started_at: null,
    });
  });

  it("refuse la relance au-delà du nombre maximal de tentatives", async () => {
    const { id } = await createAnalysis(userId);
    await advanceAnalysis(id, "uploaded");
    for (let attempt = 1; attempt <= ANALYSIS_MAX_ATTEMPTS; attempt++) {
      await setStatus(id, "status = 'extracting'");
      await setStatus(id, "status = 'failed', error_code = 'extraction_failed'");
      const row = await readAnalysis(id);
      expect(row.attempt_count).toBe(attempt);
      if (attempt < ANALYSIS_MAX_ATTEMPTS) await setStatus(id, "status = 'uploaded'");
    }
    expect(await sqlState(setStatus(id, "status = 'uploaded'"))).toBe(SQLSTATE.checkViolation);
  });

  it("refuse la relance si aucun fichier n'a été validé (échec à l'envoi)", async () => {
    const { id } = await createAnalysis(userId);
    await setStatus(id, "status = 'failed', error_code = 'upload_invalid'");
    expect(
      await sqlState(
        setStatus(id, "status = 'uploaded', mime_type = 'application/pdf', file_size_bytes = 10"),
      ),
    ).toBe(SQLSTATE.checkViolation);
  });
});

describe("détection des traitements bloqués", () => {
  const backdate = (id: string, column: string, minutes: number) =>
    // Le trigger interdit de modifier ces colonnes : on le désactive le temps de simuler le passé.
    asOwner(async (db) => {
      await db.query("alter table public.analyses disable trigger analyses_enforce_update");
      await db.query(
        `update public.analyses set ${column} = now() - make_interval(mins => $2) where id = $1`,
        [id, minutes],
      );
      await db.query("alter table public.analyses enable trigger analyses_enforce_update");
    });

  it("marque en échec un traitement sans activité depuis plus longtemps que le délai", async () => {
    // Seule l'extraction est concernée : la phase d'analyse IA est gouvernée par les baux des jobs.
    const stalled = await createAnalysis(userId);
    await advanceAnalysis(stalled.id, "extracting");
    await backdate(stalled.id, "processing_heartbeat_at", 30);

    const active = await createAnalysis(userId);
    await advanceAnalysis(active.id, "extracting");

    const { rows } = await asService((db) =>
      db.query<{ id: string }>("select public.fail_stalled_analyses(interval '15 minutes') as id"),
    );
    expect(rows.map((r) => r.id)).toEqual([stalled.id]);
    expect(await readAnalysis(stalled.id)).toMatchObject({
      status: "failed",
      error_code: "processing_timeout",
    });
    expect((await readAnalysis(active.id)).status).toBe("extracting");

    // Idempotent : un second passage ne touche plus rien.
    const again = await asService((db) => db.query("select public.fail_stalled_analyses()"));
    expect(again.rowCount).toBe(0);
  });

  it("une analyse bloquée reste relançable tant qu'il reste des tentatives", async () => {
    const { id } = await createAnalysis(userId);
    await advanceAnalysis(id, "extracting");
    await backdate(id, "processing_heartbeat_at", 60);
    await asService((db) => db.query("select public.fail_stalled_analyses()"));
    expect(await sqlState(setStatus(id, "status = 'uploaded'"))).toBe("no_error");
  });

  it("expire un envoi jamais finalisé, sans toucher aux envois récents", async () => {
    const expired = await createAnalysis(userId);
    await backdate(expired.id, "created_at", 180);
    const recent = await createAnalysis(userId);

    const { rows } = await asService((db) =>
      db.query<{ id: string }>("select public.fail_expired_uploads(interval '2 hours') as id"),
    );
    expect(rows.map((r) => r.id)).toEqual([expired.id]);
    expect(await readAnalysis(expired.id)).toMatchObject({
      status: "failed",
      error_code: "upload_expired",
    });
    expect((await readAnalysis(recent.id)).status).toBe("pending_upload");
  });
});

describe("idempotence de la création", () => {
  it("refuse deux analyses en attente d'envoi pour le même fichier d'un même compte", async () => {
    const first = await createAnalysis(userId, { filename: "meme-fichier.pdf" });
    await expect(createAnalysis(userId, { filename: "meme-fichier.pdf" })).rejects.toMatchObject({
      code: "23505",
    });

    // Un autre compte, ou un autre fichier, n'est pas concerné.
    const other = await createUser();
    await expect(createAnalysis(other.id, { filename: "meme-fichier.pdf" })).resolves.toBeDefined();
    await expect(createAnalysis(userId, { filename: "autre-fichier.pdf" })).resolves.toBeDefined();

    // Une fois le fichier reçu, le même nom peut servir à une nouvelle analyse.
    await advanceAnalysis(first.id, "uploaded");
    await expect(createAnalysis(userId, { filename: "meme-fichier.pdf" })).resolves.toBeDefined();
  });
});
