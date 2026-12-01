import { afterAll, describe, expect, it } from "vitest";
import {
  advanceAnalysis,
  asOwner,
  asService,
  asUser,
  closePool,
  createAnalysis,
  createUser,
  sqlState,
  SQLSTATE,
} from "./support/db";

afterAll(closePool);

const LEASE = 60;
const MAX_ATTEMPTS = 3;
const CRITERIA = { expertise: ["Automatisme"], certifications: ["ISO 9001"] };

type Job = {
  id: string;
  analysis_id: string;
  status: string;
  stage: string;
  stage_attempts: number;
  lease_owner: string | null;
  lease_count: number;
  retry_count: number;
  run_number: number;
  error_code: string | null;
};

async function one<T>(sql: string, params: unknown[] = []): Promise<T> {
  const { rows } = await asService((db) => db.query(sql, params));
  return rows[0] as T;
}

/** Analyse extraite (avec une page), prête à être analysée. */
async function extractedAnalysis(userId: string) {
  const { id } = await createAnalysis(userId);
  await advanceAnalysis(id, "extracting");
  await one("select public.complete_extraction($1, $2, $3::jsonb, 'page', 'test-1', 100)", [
    id,
    userId,
    JSON.stringify([
      { page_number: 1, extracted_text: "Texte fictif.", extraction_quality: "good" },
    ]),
  ]);
  return id;
}

async function enqueue(analysisId: string, userId: string, maxRuns = 3) {
  const row = await one<{ result: { outcome: string; job_id?: string } }>(
    "select public.enqueue_analysis_job($1, $2, $3::jsonb, $4) as result",
    [analysisId, userId, JSON.stringify(CRITERIA), maxRuns],
  );
  return row.result;
}

async function claim(
  worker: string,
  jobId: string | null = null,
  lease = LEASE,
): Promise<Job | null> {
  const { rows } = await asService((db) =>
    db.query<Job>("select * from public.claim_analysis_job($1, $2, $3, $4)", [
      worker,
      lease,
      MAX_ATTEMPTS,
      jobId,
    ]),
  );
  return rows[0] ?? null;
}

const readJob = (id: string) => one<Job>("select * from public.analysis_jobs where id = $1", [id]);
const readAnalysis = (id: string) =>
  one<Record<string, unknown>>("select * from public.analyses where id = $1", [id]);

async function completeStep(
  jobId: string,
  worker: string,
  key: string,
  next: string,
  output: object = { ok: true },
) {
  const row = await one<{ r: string }>(
    "select public.complete_job_step($1, $2, $3, $4::jsonb, $5::jsonb, $6) as r",
    [
      jobId,
      worker,
      key,
      JSON.stringify(output),
      JSON.stringify({
        model_name: "modele-de-test",
        api_calls: 1,
        input_tokens: 100,
        output_tokens: 20,
        duration_ms: 50,
      }),
      next,
    ],
  );
  return row.r;
}

async function failAttempt(
  jobId: string,
  worker: string,
  code: string,
  retryable: boolean,
  delay = 0,
) {
  const row = await one<{ r: string }>(
    "select public.fail_job_attempt($1, $2, $3, $4, $5, $6, $7::jsonb) as r",
    [
      jobId,
      worker,
      code,
      retryable,
      delay,
      MAX_ATTEMPTS,
      JSON.stringify({ api_calls: 1, input_tokens: 500, output_tokens: 10 }),
    ],
  );
  return row.r;
}

/** Simule la disparition de l'exécutant : le bail est déjà expiré. */
const expireLease = (jobId: string) =>
  asOwner((db) =>
    db.query(
      "update public.analysis_jobs set lease_expires_at = now() - interval '1 second' where id = $1",
      [jobId],
    ),
  );

async function finalize(jobId: string, worker: string) {
  const row = await one<{ r: string }>(
    `select public.finalize_analysis_job($1, $2, $3::jsonb, $4::jsonb, $5::jsonb, $6::jsonb,
       'CLARIFY', 58, 'medium', 65, $7::jsonb, $8::jsonb) as r`,
    [
      jobId,
      worker,
      JSON.stringify({ fictif: true }),
      JSON.stringify({ dimensions: [] }),
      JSON.stringify({ produced: 4, rejected: 1 }),
      JSON.stringify({ steps: [] }),
      JSON.stringify({
        schema: "result-test",
        prompt: "prompt-test",
        scoring: "scoring-test",
        model: "modele-de-test",
      }),
      JSON.stringify({
        processing_strategy: "single_call",
        call_count: 4,
        input_tokens: 1000,
        output_tokens: 200,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0,
        duration_ms: 1234,
        page_count: 1,
        estimated_cost_usd: 0.0123,
        pricing_version: "test",
        retry_count: 0,
        batch_count: 1,
      }),
    ],
  );
  return row.r;
}

describe("lancement d'une analyse", () => {
  it("passe l'analyse en analyzing, fige les critères et crée un job en attente", async () => {
    const user = await createUser();
    const analysisId = await extractedAnalysis(user.id);

    const result = await enqueue(analysisId, user.id);
    expect(result.outcome).toBe("enqueued");

    const analysis = await readAnalysis(analysisId);
    expect(analysis).toMatchObject({ status: "analyzing", criteria_snapshot: CRITERIA });
    expect(await readJob(result.job_id!)).toMatchObject({
      status: "queued",
      stage: "prepare",
      run_number: 1,
      stage_attempts: 0,
      lease_owner: null,
    });
  });

  it("est idempotent : un second lancement renvoie le job actif, sans en créer un autre", async () => {
    const user = await createUser();
    const analysisId = await extractedAnalysis(user.id);
    const first = await enqueue(analysisId, user.id);

    const [second, third] = await Promise.all([
      enqueue(analysisId, user.id),
      enqueue(analysisId, user.id),
    ]);
    expect(second).toEqual({ outcome: "already_running", job_id: first.job_id });
    expect(third).toEqual({ outcome: "already_running", job_id: first.job_id });
    const { n } = await one<{ n: number }>(
      "select count(*)::int as n from public.analysis_jobs where analysis_id = $1",
      [analysisId],
    );
    expect(n).toBe(1);
  });

  it("lancements simultanés : un seul job est créé", async () => {
    const user = await createUser();
    const analysisId = await extractedAnalysis(user.id);
    const results = await Promise.all(
      Array.from({ length: 5 }, () => enqueue(analysisId, user.id)),
    );
    expect(results.filter((r) => r.outcome === "enqueued")).toHaveLength(1);
    expect(new Set(results.map((r) => r.job_id)).size).toBe(1);
  });

  it("refuse l'analyse d'un autre compte et les analyses qui ne sont pas extraites", async () => {
    const owner = await createUser();
    const intruder = await createUser();
    const analysisId = await extractedAnalysis(owner.id);
    expect((await enqueue(analysisId, intruder.id)).outcome).toBe("not_found");
    expect((await readAnalysis(analysisId)).status).toBe("extracted");

    for (const target of ["uploaded", "extracting"] as const) {
      const { id } = await createAnalysis(owner.id);
      await advanceAnalysis(id, target);
      expect((await enqueue(id, owner.id)).outcome).toBe("state_conflict");
    }
    const pending = await createAnalysis(owner.id);
    expect((await enqueue(pending.id, owner.id)).outcome).toBe("state_conflict");
  });

  it("n'est pas appelable depuis le navigateur", async () => {
    const user = await createUser();
    const analysisId = await extractedAnalysis(user.id);
    const state = await sqlState(
      asUser(user.id, (db) =>
        db.query("select public.enqueue_analysis_job($1, $2, '{}'::jsonb, 3)", [
          analysisId,
          user.id,
        ]),
      ),
    );
    expect(state).toBe(SQLSTATE.insufficientPrivilege);
  });
});

describe("acquisition sous bail", () => {
  it("un exécutant obtient le job, avec un bail et un battement", async () => {
    const user = await createUser();
    const { job_id } = await enqueue(await extractedAnalysis(user.id), user.id);

    const job = await claim("worker-a", job_id!);
    expect(job).toMatchObject({
      id: job_id,
      status: "running",
      lease_owner: "worker-a",
      lease_count: 1,
    });
    const row = await one<{ ok: boolean }>(
      "select lease_expires_at > now() and started_at is not null and last_heartbeat_at is not null as ok from public.analysis_jobs where id = $1",
      [job_id],
    );
    expect(row.ok).toBe(true);
  });

  it("course entre exécutants : un job n'est jamais confié deux fois", async () => {
    const user = await createUser();
    const { job_id } = await enqueue(await extractedAnalysis(user.id), user.id);

    const claims = await Promise.all(
      Array.from({ length: 8 }, (_, i) => claim(`worker-${i}`, job_id!)),
    );
    const winners = claims.filter((c) => c !== null);
    expect(winners).toHaveLength(1);
    expect((await readJob(job_id!)).lease_count).toBe(1);
    // Tant que le bail court, personne d'autre ne peut prendre le job.
    expect(await claim("worker-tardif", job_id!)).toBeNull();
  });

  it("plusieurs jobs en attente sont répartis sans doublon entre exécutants simultanés", async () => {
    const user = await createUser();
    const jobIds: string[] = [];
    for (let i = 0; i < 4; i++)
      jobIds.push((await enqueue(await extractedAnalysis(user.id), user.id)).job_id!);

    const claims = await Promise.all(Array.from({ length: 12 }, (_, i) => claim(`pool-${i}`)));
    const claimed = claims.filter((c): c is Job => c !== null).map((c) => c.id);
    expect(new Set(claimed).size).toBe(claimed.length);
    for (const id of jobIds) expect(claimed).toContain(id);
    for (const id of jobIds)
      await failAttempt(id, (await readJob(id)).lease_owner!, "test_cleanup", false);
  });

  it("le battement prolonge le bail de son détenteur et de lui seul", async () => {
    const user = await createUser();
    const { job_id } = await enqueue(await extractedAnalysis(user.id), user.id);
    await claim("worker-a", job_id!);

    expect(
      (
        await one<{ r: boolean }>(
          "select public.heartbeat_analysis_job($1, 'worker-a', 120) as r",
          [job_id],
        )
      ).r,
    ).toBe(true);
    expect(
      (
        await one<{ r: boolean }>(
          "select public.heartbeat_analysis_job($1, 'worker-b', 120) as r",
          [job_id],
        )
      ).r,
    ).toBe(false);
    const row = await one<{ ok: boolean }>(
      "select lease_expires_at > now() + interval '90 seconds' as ok from public.analysis_jobs where id = $1",
      [job_id],
    );
    expect(row.ok).toBe(true);
  });

  it("un job dont la reprise est programmée plus tard n'est pas encore disponible", async () => {
    const user = await createUser();
    const { job_id } = await enqueue(await extractedAnalysis(user.id), user.id);
    await claim("worker-a", job_id!);
    expect(await failAttempt(job_id!, "worker-a", "ai_rate_limited", true, 3600)).toBe(
      "retry_scheduled",
    );
    expect(await claim("worker-b", job_id!)).toBeNull();
    await asOwner((db) =>
      db.query("update public.analysis_jobs set next_run_at = now() where id = $1", [job_id]),
    );
    expect(await claim("worker-b", job_id!)).toMatchObject({
      lease_owner: "worker-b",
      stage_attempts: 1,
      retry_count: 1,
    });
  });
});

describe("expiration du bail et reprise", () => {
  it("un bail expiré est repris par un autre exécutant, qui retrouve les étapes déjà faites", async () => {
    const user = await createUser();
    const { job_id } = await enqueue(await extractedAnalysis(user.id), user.id);
    await claim("worker-a", job_id!);
    expect(await completeStep(job_id!, "worker-a", "prepare", "extract_facts")).toBe("saved");
    expect(
      await completeStep(job_id!, "worker-a", "extract:1", "verify_citations", { facts: ["a"] }),
    ).toBe("saved");

    await expireLease(job_id!);
    const resumed = await claim("worker-b", job_id!);
    expect(resumed).toMatchObject({
      lease_owner: "worker-b",
      stage: "verify_citations",
      stage_attempts: 1,
      lease_count: 2,
    });

    const { rows } = await asService((db) =>
      db.query<{ step_key: string; output: unknown }>(
        "select step_key, output from public.analysis_job_steps where job_id = $1 order by created_at",
        [job_id],
      ),
    );
    expect(rows).toEqual([
      { step_key: "prepare", output: { ok: true } },
      { step_key: "extract:1", output: { facts: ["a"] } },
    ]);

    // L'ancien exécutant, s'il revient, ne peut plus rien écrire.
    expect(await completeStep(job_id!, "worker-a", "verify", "consolidate")).toBe("lease_lost");
    expect(await failAttempt(job_id!, "worker-a", "x_error", false)).toBe("lease_lost");
    expect(await finalize(job_id!, "worker-a")).toBe("lease_lost");
    expect(
      (
        await one<{ r: boolean }>("select public.heartbeat_analysis_job($1, 'worker-a', 60) as r", [
          job_id,
        ])
      ).r,
    ).toBe(false);
  });

  it("une étape déjà enregistrée n'est jamais écrasée (appel rejoué)", async () => {
    const user = await createUser();
    const { job_id } = await enqueue(await extractedAnalysis(user.id), user.id);
    await claim("worker-a", job_id!);
    await completeStep(job_id!, "worker-a", "extract:1", "verify_citations", {
      facts: ["original"],
    });
    expect(
      await completeStep(job_id!, "worker-a", "extract:1", "verify_citations", {
        facts: ["rejoué"],
      }),
    ).toBe("already_saved");
    const row = await one<{ output: unknown }>(
      "select output from public.analysis_job_steps where job_id = $1 and step_key = 'extract:1'",
      [job_id],
    );
    expect(row.output).toEqual({ facts: ["original"] });
  });

  it("après trop de baux expirés sur la même étape, le job et l'analyse échouent proprement", async () => {
    const user = await createUser();
    const analysisId = await extractedAnalysis(user.id);
    const { job_id } = await enqueue(analysisId, user.id);

    for (let attempt = 1; attempt < MAX_ATTEMPTS; attempt++) {
      expect(await claim(`worker-${attempt}`, job_id!)).not.toBeNull();
      await expireLease(job_id!);
    }
    expect(await claim("worker-final", job_id!)).not.toBeNull();
    await expireLease(job_id!);
    expect(await claim("worker-de-trop", job_id!)).toBeNull();

    expect(await readJob(job_id!)).toMatchObject({
      status: "failed",
      error_code: "processing_timeout",
      lease_owner: null,
    });
    expect(await readAnalysis(analysisId)).toMatchObject({
      status: "failed",
      error_code: "processing_timeout",
    });
  });

  it("une étape réussie remet le compteur de tentatives à zéro", async () => {
    const user = await createUser();
    const { job_id } = await enqueue(await extractedAnalysis(user.id), user.id);
    await claim("worker-a", job_id!);
    await expireLease(job_id!);
    expect(await claim("worker-b", job_id!)).toMatchObject({ stage_attempts: 1 });
    await completeStep(job_id!, "worker-b", "prepare", "extract_facts");
    expect(await readJob(job_id!)).toMatchObject({ stage_attempts: 0, stage: "extract_facts" });
  });

  it("un exécutant peut rendre le job sans échec ; il est immédiatement disponible", async () => {
    const user = await createUser();
    const { job_id } = await enqueue(await extractedAnalysis(user.id), user.id);
    await claim("worker-a", job_id!);
    expect(
      (
        await one<{ r: boolean }>("select public.release_analysis_job($1, 'worker-a') as r", [
          job_id,
        ])
      ).r,
    ).toBe(true);
    expect(await claim("worker-b", job_id!)).toMatchObject({
      lease_owner: "worker-b",
      stage_attempts: 0,
    });
  });
});

describe("échecs", () => {
  it("échec temporaire : reprise programmée, consommation de la tentative comptabilisée", async () => {
    const user = await createUser();
    const analysisId = await extractedAnalysis(user.id);
    const { job_id } = await enqueue(analysisId, user.id);
    await claim("worker-a", job_id!);

    expect(await failAttempt(job_id!, "worker-a", "ai_rate_limited", true)).toBe("retry_scheduled");
    const job = await readJob(job_id!);
    expect(job).toMatchObject({
      status: "queued",
      stage_attempts: 1,
      retry_count: 1,
      error_code: null,
      lease_owner: null,
    });
    expect(
      await one(
        "select failed_api_calls, failed_input_tokens::int as failed_input_tokens from public.analysis_jobs where id = $1",
        [job_id],
      ),
    ).toEqual({
      failed_api_calls: 1,
      failed_input_tokens: 500,
    });
    expect((await readAnalysis(analysisId)).status).toBe("analyzing");
  });

  it("échecs temporaires répétés : échec définitif après le nombre maximal de tentatives", async () => {
    const user = await createUser();
    const analysisId = await extractedAnalysis(user.id);
    const { job_id } = await enqueue(analysisId, user.id);
    const outcomes: string[] = [];
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      await claim(`worker-${attempt}`, job_id!);
      outcomes.push(await failAttempt(job_id!, `worker-${attempt}`, "ai_unavailable", true));
    }
    expect(outcomes).toEqual(["retry_scheduled", "retry_scheduled", "failed"]);
    expect(await readJob(job_id!)).toMatchObject({
      status: "failed",
      error_code: "ai_unavailable",
    });
    expect(await readAnalysis(analysisId)).toMatchObject({
      status: "failed",
      error_code: "ai_unavailable",
      verdict: null,
    });
  });

  it("échec permanent : aucune nouvelle tentative", async () => {
    const user = await createUser();
    const analysisId = await extractedAnalysis(user.id);
    const { job_id } = await enqueue(analysisId, user.id);
    await claim("worker-a", job_id!);
    expect(await failAttempt(job_id!, "worker-a", "model_not_found", false)).toBe("failed");
    expect(await readJob(job_id!)).toMatchObject({
      status: "failed",
      error_code: "model_not_found",
      retry_count: 0,
    });
    expect(await readAnalysis(analysisId)).toMatchObject({
      status: "failed",
      error_code: "model_not_found",
    });
    expect(await claim("worker-b", job_id!)).toBeNull();
  });

  it("une analyse échouée se relance sans réextraction, dans la limite du nombre de lancements", async () => {
    const user = await createUser();
    const analysisId = await extractedAnalysis(user.id);
    const first = await enqueue(analysisId, user.id, 2);
    await claim("worker-a", first.job_id!);
    await failAttempt(first.job_id!, "worker-a", "ai_unavailable", false);

    const second = await enqueue(analysisId, user.id, 2);
    expect(second.outcome).toBe("enqueued");
    expect(await readJob(second.job_id!)).toMatchObject({ run_number: 2, status: "queued" });
    const analysis = await readAnalysis(analysisId);
    expect(analysis).toMatchObject({
      status: "analyzing",
      error_code: null,
      attempt_count: 1,
      page_count: 1,
    });
    expect(
      (
        await one<{ n: number }>(
          "select count(*)::int as n from public.document_pages where analysis_id = $1",
          [analysisId],
        )
      ).n,
    ).toBe(1);

    await claim("worker-b", second.job_id!);
    await failAttempt(second.job_id!, "worker-b", "ai_unavailable", false);
    expect((await enqueue(analysisId, user.id, 2)).outcome).toBe("max_runs_reached");
    expect((await readAnalysis(analysisId)).status).toBe("failed");
  });
});

describe("clôture", () => {
  it("enregistre résultat, verdict et usage en une transaction, puis vide les points de reprise", async () => {
    const user = await createUser();
    const analysisId = await extractedAnalysis(user.id);
    const { job_id } = await enqueue(analysisId, user.id);
    await claim("worker-a", job_id!);
    await completeStep(job_id!, "worker-a", "extract:1", "verify_citations", {
      facts: ["sensible"],
    });

    expect(await finalize(job_id!, "worker-a")).toBe("completed");

    expect(await readAnalysis(analysisId)).toMatchObject({
      status: "completed",
      verdict: "CLARIFY",
      score: 58,
      confidence: "medium",
    });
    expect(await readJob(job_id!)).toMatchObject({
      status: "succeeded",
      stage: "finalize",
      lease_owner: null,
    });
    const result = await one<Record<string, unknown>>(
      "select * from public.analysis_results where analysis_id = $1",
      [analysisId],
    );
    expect(result).toMatchObject({
      schema_version: "result-test",
      prompt_version: "prompt-test",
      scoring_version: "scoring-test",
      model_name: "modele-de-test",
      coverage: 65,
      structured_result: { fictif: true },
      citation_stats: { produced: 4, rejected: 1 },
    });
    const usage = await one<Record<string, unknown>>(
      "select event_type, attempt_number, outcome, model_name, call_count, input_tokens, output_tokens, estimated_cost_usd::float as cost, batch_count from public.usage_events where analysis_id = $1 and event_type = 'analysis_attempt'",
      [analysisId],
    );
    expect(usage).toEqual({
      event_type: "analysis_attempt",
      attempt_number: 1,
      outcome: "completed",
      model_name: "modele-de-test",
      call_count: 4,
      input_tokens: 1000,
      output_tokens: 200,
      cost: 0.0123,
      batch_count: 1,
    });
    const step = await one<{ output: unknown; input_tokens: number }>(
      "select output, input_tokens from public.analysis_job_steps where job_id = $1",
      [job_id],
    );
    expect(step).toEqual({ output: {}, input_tokens: 100 });
  });

  it("clôture rejouée : sans effet ; le quota n'est pas consommé par l'analyse IA", async () => {
    const user = await createUser();
    const analysisId = await extractedAnalysis(user.id);
    const { job_id } = await enqueue(analysisId, user.id);
    await claim("worker-a", job_id!);
    await finalize(job_id!, "worker-a");
    expect(await finalize(job_id!, "worker-a")).toBe("already_completed");
    const counts = await one(
      "select count(*) filter (where event_type = 'analysis_attempt')::int as attempts, count(*) filter (where event_type = 'analysis_created')::int as created from public.usage_events where analysis_id = $1",
      [analysisId],
    );
    expect(counts).toEqual({ attempts: 1, created: 1 });
    // Une analyse terminée ne se relance pas.
    expect((await enqueue(analysisId, user.id)).outcome).toBe("state_conflict");
  });

  it("supprimer l'analyse supprime ses jobs et points de reprise, pas ses événements d'usage", async () => {
    const user = await createUser();
    const analysisId = await extractedAnalysis(user.id);
    const { job_id } = await enqueue(analysisId, user.id);
    await claim("worker-a", job_id!);
    await completeStep(job_id!, "worker-a", "prepare", "extract_facts");
    await finalize(job_id!, "worker-a");

    await asService((db) => db.query("delete from public.analyses where id = $1", [analysisId]));
    const left = await one(
      "select (select count(*)::int from public.analysis_jobs where id = $1) as jobs, (select count(*)::int from public.analysis_job_steps where job_id = $1) as steps, (select count(*)::int from public.analysis_results where analysis_id = $2) as results, (select count(*)::int from public.usage_events where analysis_id = $2) as usage",
      [job_id, analysisId],
    );
    expect(left).toEqual({ jobs: 0, steps: 0, results: 0, usage: 2 });
  });
});

describe("isolation et confidentialité", () => {
  it("un utilisateur ne voit que l'avancement de ses propres jobs, sans les colonnes internes", async () => {
    const alice = await createUser();
    const bob = await createUser();
    const aliceJob = (await enqueue(await extractedAnalysis(alice.id), alice.id)).job_id!;
    const bobJob = (await enqueue(await extractedAnalysis(bob.id), bob.id)).job_id!;

    const own = await asUser(alice.id, (db) =>
      db.query("select id, status, stage from public.analysis_jobs"),
    );
    expect(own.rows).toEqual([{ id: aliceJob, status: "queued", stage: "prepare" }]);
    const foreign = await asUser(alice.id, (db) =>
      db.query("select id from public.analysis_jobs where id = $1", [bobJob]),
    );
    expect(foreign.rows).toEqual([]);

    for (const sql of [
      "select lease_owner from public.analysis_jobs",
      "select failed_input_tokens from public.analysis_jobs",
      "select * from public.analysis_jobs",
      "select * from public.analysis_job_steps",
      "update public.analysis_jobs set status = 'succeeded'",
      "delete from public.analysis_jobs",
      "insert into public.analysis_job_steps (job_id, step_key, output) values (gen_random_uuid(), 'prepare', '{}')",
    ]) {
      expect(await sqlState(asUser(alice.id, (db) => db.query(sql))), sql).toBe(
        SQLSTATE.insufficientPrivilege,
      );
    }
  });

  it("le coût et les tokens ne sont pas lisibles depuis le navigateur", async () => {
    const user = await createUser();
    const analysisId = await extractedAnalysis(user.id);
    const { job_id } = await enqueue(analysisId, user.id);
    await claim("worker-a", job_id!);
    await finalize(job_id!, "worker-a");

    const result = await asUser(user.id, (db) =>
      db.query(
        "select structured_result, coverage, model_name from public.analysis_results where analysis_id = $1",
        [analysisId],
      ),
    );
    expect(result.rows).toEqual([
      { structured_result: { fictif: true }, coverage: 65, model_name: "modele-de-test" },
    ]);
    for (const sql of [
      "select metrics from public.analysis_results",
      "select * from public.analysis_results",
      "select estimated_cost_usd from public.usage_events",
      "select input_tokens from public.usage_events",
      "select * from public.usage_events",
    ]) {
      expect(await sqlState(asUser(user.id, (db) => db.query(sql))), sql).toBe(
        SQLSTATE.insufficientPrivilege,
      );
    }
    const events = await asUser(user.id, (db) =>
      db.query("select event_type from public.usage_events order by event_type"),
    );
    expect(events.rows.map((r) => r.event_type)).toEqual(["analysis_created", "analysis_attempt"]);
  });
});
