import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { LlmError } from "@/lib/ai/llm";
import type { AnalysisResult } from "@/lib/ai/result";
import type { ExtractionOutput } from "@/lib/ai/schemas";
import { SupabaseAnalysisData, SupabaseJobQueue } from "@/lib/ai/supabase-queue";
import { runWorker, type WorkerDeps } from "@/lib/ai/worker";
import { launchAnalysis, loadCompanyCriteria } from "@/lib/analyses/launch";
import { confirmUpload, createAnalysis, deleteAnalysis, getQuota } from "@/lib/analyses/service";
import { PROMPT_VERSION, RESULT_SCHEMA_VERSION, WORKER } from "@/lib/config/analysis";
import { SCORING_VERSION } from "@/lib/config/scoring";
import { AppError } from "@/lib/errors/app-error";
import { COMPANY, DOSSIERS } from "../benchmark/dataset";
import { dateItem, extraction, requirement, risk, summaryItem } from "../support/ai-builders";
import { buildPdf } from "../support/pdf-builder";
import { ScriptedLlm, type Script } from "../support/scripted-llm";
import {
  admin,
  browserUpload,
  cleanupTestUsers,
  countRows,
  createTestUser,
  readRow,
  realDeps,
  type TestUser,
} from "./support";

/**
 * Moteur d'analyse contre le VRAI projet Supabase : file d'attente (baux, reprises, verrous),
 * points de reprise, enregistrement du résultat, quotas et isolation entre comptes.
 *
 * Le modèle est remplacé par des réponses écrites à la main (ScriptedLlm) : ces tests
 * vérifient la mécanique, pas la qualité d'analyse. Le document est le dossier fictif A,
 * envoyé et extrait par le vrai pipeline documentaire.
 */

const DOSSIER_A = DOSSIERS.find((dossier) => dossier.id === "A")!;
const PDF = buildPdf(DOSSIER_A.pages.map((lines) => ({ kind: "text" as const, lines })));
const TODAY = () => new Date("2026-12-01T09:00:00Z");
const FAST = { heartbeatIntervalMs: 60_000, invocationBudgetMs: 120_000, minTimeForModelStepMs: 0 };

const EXTRACTION: ExtractionOutput = extraction({
  summary: [
    summaryItem({
      field: "subject",
      value: "Modernisation de la supervision de la station de pompage",
      quote: "la modernisation de la supervision de la station",
      source_locator: 1,
    }),
    summaryItem({
      field: "budget",
      value: "180 000 euros hors taxes",
      quote: "Le budget prévisionnel de l'opération est de 180 000 euros hors taxes.",
      source_locator: 1,
    }),
    summaryItem({
      field: "submission_deadline",
      value: "15 février 2027 à 12h00",
      quote: "Date limite de remise des offres : 15 février 2027 à 12h00.",
      source_locator: 3,
    }),
  ],
  requirements: [
    requirement({
      quote: "Le candidat doit être titulaire de la certification ISO 9001 en cours de validité.",
      source_locator: 2,
      category: "certification",
    }),
    requirement({ quote: "doivent utiliser le protocole OPC UA", source_locator: 2 }),
    // Extrait absent du document : il doit être marqué non vérifié et ne servir à rien.
    requirement({
      quote: "Le titulaire doit fournir trois références nucléaires.",
      source_locator: 2,
    }),
  ],
  dates: [
    dateItem({
      kind: "submission_deadline",
      quote: "Date limite de remise des offres : 15 février 2027 à 12h00.",
      source_locator: 3,
      normalized_value: "2027-02-15",
    }),
  ],
  risks: [
    risk({
      quote: "une pénalité de 150 euros par jour calendaire est appliquée",
      source_locator: 3,
      severity: "low",
    }),
  ],
});

const level = (dimension: string, value: string, factIds: string[], criteria: string[]) => ({
  dimension,
  level: value,
  justification: "Justification fictive de test.",
  fact_ids: factIds,
  criteria_used: criteria,
  missing_information: [],
  confidence: "high",
});

const SCRIPT: Script = {
  extract: () => EXTRACTION,
  evaluate: () =>
    ({
      dimensions: [
        level("technical_fit", "strong", ["REQ-002"], ["technologies"]),
        level("eligibility", "strong", ["REQ-001"], ["certifications"]),
        level("schedule", "good", ["DAT-001"], ["minimum_lead_time_days"]),
        level("geography", "strong", ["SUM-001"], ["geographic_scope"]),
        level("budget", "good", ["SUM-002"], ["minimum_budget"]),
      ],
      blocker_candidates: [],
      strengths: [],
    }) as never,
};

let alice: TestUser;
let bob: TestUser;
const queue = new SupabaseJobQueue(admin);
const data = new SupabaseAnalysisData(admin);

function worker(llm: ScriptedLlm, overrides: Partial<WorkerDeps> = {}): WorkerDeps {
  return { llm, queue, data, now: TODAY, config: FAST, sleep: async () => {}, ...overrides };
}

/** Envoie le dossier A par le chemin réel du navigateur et l'extrait : état « extracted ». */
async function extractedAnalysis(user: TestUser, filename: string): Promise<string> {
  const deps = realDeps();
  const created = await createAnalysis(deps, user.id, { filename, sizeBytes: PDF.length });
  const response = await browserUpload(created.upload!, PDF);
  if (!response.ok) throw new Error(`envoi refusé : ${response.status}`);
  const confirmed = await confirmUpload(deps, user.id, created.analysis.id);
  expect(confirmed.status).toBe("extracted");
  return created.analysis.id;
}

async function launch(user: TestUser, analysisId: string) {
  return launchAnalysis(
    {
      store: realDeps().store,
      queue,
      criteria: (userId) => loadCompanyCriteria(admin, userId),
    },
    user.id,
    analysisId,
  );
}

const jobRow = async (jobId: string) =>
  (await admin.from("analysis_jobs").select("*").eq("id", jobId).single()).data!;

beforeAll(async () => {
  [alice, bob] = await Promise.all([createTestUser("moteur-a"), createTestUser("moteur-b")]);
  const { error } = await alice.client
    .from("company_criteria")
    .upsert({ user_id: alice.id, ...COMPANY }, { onConflict: "user_id" });
  if (error) throw new Error(`critères : ${error.message}`);
});

afterAll(cleanupTestUsers);

beforeEach(() => {
  for (const method of ["info", "warn", "error"] as const)
    if (!process.env.DEBUG_LOGS) vi.spyOn(console, method).mockImplementation(() => {});
});

describe("analyse complète sur la vraie base", () => {
  let analysisId: string;
  let jobId: string;
  let llm: ScriptedLlm;

  beforeAll(async () => {
    analysisId = await extractedAnalysis(alice, "dossier-a-complet.pdf");
    const launched = await launch(alice, analysisId);
    jobId = launched.jobId;
    expect(launched.started).toBe(true);
    expect((await readRow(analysisId)).status).toBe("analyzing");

    // Les critères sont modifiés APRÈS le lancement : l'analyse doit utiliser l'instantané.
    await alice.client
      .from("company_criteria")
      .update({ certifications: ["Certification ajoutée après le lancement"] })
      .eq("user_id", alice.id);

    llm = new ScriptedLlm(SCRIPT, "modele-de-test");
    const report = await runWorker(worker(llm), { jobId });
    expect(report.jobs.map((job) => job.outcome)).toEqual(["completed"]);

    await alice.client
      .from("company_criteria")
      .update({ certifications: COMPANY.certifications })
      .eq("user_id", alice.id);
  });

  it("termine l'analyse et enregistre verdict, score et confiance calculés par le code", async () => {
    const row = await readRow(analysisId);
    expect(row).toMatchObject({ status: "completed", verdict: "GO", error_code: null });
    expect(row.score).toBeGreaterThanOrEqual(70);
    expect(["medium", "high"]).toContain(row.confidence);
    expect(await jobRow(jobId)).toMatchObject({
      status: "succeeded",
      stage: "finalize",
      lease_owner: null,
      run_number: 1,
    });
  });

  it("enregistre le résultat versionné, le modèle exact et les statistiques de citations", async () => {
    const { data: stored } = await admin
      .from("analysis_results")
      .select("*")
      .eq("analysis_id", analysisId)
      .single();
    expect(stored).toMatchObject({
      schema_version: RESULT_SCHEMA_VERSION,
      prompt_version: PROMPT_VERSION,
      scoring_version: SCORING_VERSION,
      model_name: "modele-de-test",
      coverage: 100,
    });
    expect(stored!.citation_stats).toMatchObject({ produced: 8, rejected: 1 });
    expect(stored!.metrics).toMatchObject({
      model: "modele-de-test",
      api_calls: 4,
      simulated: false,
    });

    const result = stored!.structured_result as AnalysisResult;
    expect(result.verdict.value).toBe("GO");
    const unverified = result.facts.filter((fact) => fact.verification_status === "UNVERIFIED");
    expect(unverified.map((fact) => fact.title)).toEqual([
      "Le titulaire doit fournir trois références nucléaires.",
    ]);
    // Citations retrouvées dans le texte réellement extrait du PDF, au bon repère.
    const deadline = result.facts.find((fact) => fact.id === "DAT-001")!;
    expect(deadline.sources[0]).toMatchObject({ locator: 3, status: "VERIFIED_EXACT" });
  });

  it("utilise les critères figés au lancement, pas ceux modifiés ensuite", async () => {
    const { data: stored } = await admin
      .from("analysis_results")
      .select("structured_result")
      .eq("analysis_id", analysisId)
      .single();
    const result = stored!.structured_result as AnalysisResult;
    expect(result.company.criteria?.certifications).toEqual(COMPANY.certifications);
    expect((await readRow(analysisId)).criteria_snapshot.certifications).toEqual(
      COMPANY.certifications,
    );
  });

  it("n'appelle le modèle que quatre fois et vide les données intermédiaires", async () => {
    expect(llm.calls.map((call) => call.step)).toEqual([
      "extract",
      "consolidate",
      "evaluate",
      "synthesize",
    ]);
    // Les étapes restent pour l'observabilité (durées, tokens), vidées de tout contenu.
    const { data: steps } = await admin
      .from("analysis_job_steps")
      .select("step_key, output")
      .eq("job_id", jobId);
    expect(steps).toHaveLength(7);
    expect(steps!.every((step) => JSON.stringify(step.output) === "{}")).toBe(true);
  });

  it("journalise la consommation sans aucun contenu documentaire", async () => {
    const { data: events } = await admin
      .from("usage_events")
      .select("*")
      .eq("analysis_id", analysisId)
      .eq("event_type", "analysis_attempt");
    expect(events).toHaveLength(1);
    expect(events![0]).toMatchObject({
      user_id: alice.id,
      outcome: "completed",
      model_name: "modele-de-test",
      call_count: 4,
      input_tokens: 4000,
      output_tokens: 800,
      batch_count: 1,
      retry_count: 0,
    });
    const serialized = JSON.stringify(events);
    for (const fragment of ["Valfictif", "dossier-a-complet", "ISO 9001", "pénalité"])
      expect(serialized).not.toContain(fragment);
  });

  it("ne consomme pas d'analyse supplémentaire : le quota a été décompté à l'extraction", async () => {
    expect((await getQuota(realDeps(), alice.id)).used).toBe(1);
  });

  it("laisse le propriétaire lire son résultat et l'état du traitement, mais pas les coûts", async () => {
    const own = await alice.client
      .from("analysis_results")
      .select("structured_result, coverage, model_name")
      .eq("analysis_id", analysisId);
    expect(own.error).toBeNull();
    expect(own.data).toHaveLength(1);

    const metrics = await alice.client
      .from("analysis_results")
      .select("metrics")
      .eq("analysis_id", analysisId);
    expect(metrics.error?.code).toBe("42501");

    const job = await alice.client
      .from("analysis_jobs")
      .select("id, status, stage, run_number")
      .eq("analysis_id", analysisId);
    expect(job.data).toEqual([
      { id: jobId, status: "succeeded", stage: "finalize", run_number: 1 },
    ]);
    const internals = await alice.client
      .from("analysis_jobs")
      .select("lease_owner, failed_input_tokens")
      .eq("analysis_id", analysisId);
    expect(internals.error?.code).toBe("42501");

    const usage = await alice.client
      .from("usage_events")
      .select("input_tokens")
      .eq("user_id", alice.id);
    expect(usage.error?.code).toBe("42501");
  });

  it("ne laisse rien voir ni modifier à un autre compte", async () => {
    const result = await bob.client
      .from("analysis_results")
      .select("coverage")
      .eq("analysis_id", analysisId);
    expect(result.data).toEqual([]);
    const job = await bob.client.from("analysis_jobs").select("id").eq("analysis_id", analysisId);
    expect(job.data).toEqual([]);
    const steps = await bob.client.from("analysis_job_steps").select("job_id").eq("job_id", jobId);
    expect(steps.data ?? []).toEqual([]);

    await expect(launch(bob, analysisId)).rejects.toMatchObject({ code: "analysis_not_found" });
    const write = await alice.client
      .from("analysis_jobs")
      .update({ status: "queued" })
      .eq("id", jobId);
    expect(write.error).not.toBeNull();
    const rpc = await alice.client.rpc("claim_analysis_job", {
      p_worker: "intrus",
      p_lease_seconds: 60,
      p_max_stage_attempts: 3,
    });
    expect(rpc.error).not.toBeNull();
  });

  it("refuse de relancer une analyse terminée", async () => {
    await expect(launch(alice, analysisId)).rejects.toMatchObject({ code: "analysis_not_ready" });
  });

  it("supprime le résultat, les traitements et les pages avec l'analyse, en conservant le quota", async () => {
    await deleteAnalysis(realDeps(), alice.id, analysisId);
    expect(await readRow(analysisId)).toBeNull();
    expect(await countRows("analysis_results", "analysis_id", analysisId)).toBe(0);
    expect(await countRows("analysis_jobs", "analysis_id", analysisId)).toBe(0);
    expect(await countRows("document_pages", "analysis_id", analysisId)).toBe(0);
    expect((await getQuota(realDeps(), alice.id)).used).toBe(1);
  });
});

describe("concurrence, bail et reprise", () => {
  it("un seul exécutant obtient le traitement quand deux le réclament en même temps", async () => {
    const user = await createTestUser("moteur-course");
    const analysisId = await extractedAnalysis(user, "dossier-a-course.pdf");
    const { jobId } = await launch(user, analysisId);

    const claims = await Promise.all([
      queue.claim("executant-1", 120, 3, jobId),
      queue.claim("executant-2", 120, 3, jobId),
    ]);
    expect(claims.filter((job) => job !== null)).toHaveLength(1);
    expect(["executant-1", "executant-2"]).toContain((await jobRow(jobId)).lease_owner);

    // Tant que le bail court, personne d'autre ne peut prendre le traitement.
    expect(await queue.claim("executant-3", 120, 3, jobId)).toBeNull();
    // Un second lancement renvoie le traitement en cours, sans en créer un autre.
    const again = await launch(user, analysisId);
    expect(again).toMatchObject({ jobId, started: false });
    expect(await countRows("analysis_jobs", "analysis_id", analysisId)).toBe(1);
  });

  it("deux exécutants lancés ensemble ne produisent qu'une analyse et qu'une série d'appels", async () => {
    const user = await createTestUser("moteur-double");
    const analysisId = await extractedAnalysis(user, "dossier-a-double.pdf");
    const { jobId } = await launch(user, analysisId);
    const first = new ScriptedLlm(SCRIPT, "modele-de-test");
    const second = new ScriptedLlm(SCRIPT, "modele-de-test");

    await Promise.all([runWorker(worker(first), { jobId }), runWorker(worker(second), { jobId })]);

    expect(first.calls.length + second.calls.length).toBe(4);
    expect((await readRow(analysisId)).status).toBe("completed");
    const { count } = await admin
      .from("usage_events")
      .select("*", { count: "exact", head: true })
      .eq("analysis_id", analysisId)
      .eq("event_type", "analysis_attempt");
    expect(count).toBe(1);
  });

  it("reprend après un exécutant interrompu sans refaire les étapes déjà validées", async () => {
    const user = await createTestUser("moteur-reprise");
    const analysisId = await extractedAnalysis(user, "dossier-a-reprise.pdf");
    const { jobId } = await launch(user, analysisId);

    // L'exécutant A se fige pendant la consolidation (simule un arrêt brutal du serveur).
    let release: (() => void) | undefined;
    const frozen = new Promise<void>((resolve) => (release = resolve));
    const stalled = new ScriptedLlm(
      {
        ...SCRIPT,
        consolidate: async () => {
          await frozen;
          return { contradictions: [], missing_information: [] };
        },
      },
      "modele-de-test",
    );
    const zombie = runWorker(worker(stalled), { jobId });
    await vi.waitFor(
      async () => expect(await countRows("analysis_job_steps", "job_id", jobId)).toBe(3),
      { timeout: 30_000, interval: 250 },
    );
    expect((await jobRow(jobId)).stage).toBe("consolidate");

    // Le bail est encore valide : un autre exécutant ne peut rien prendre.
    expect(await queue.claim("executant-b", 120, 3, jobId)).toBeNull();

    // Le bail expire sans signe de vie.
    await admin
      .from("analysis_jobs")
      .update({ lease_expires_at: new Date(Date.now() - 60_000).toISOString() })
      .eq("id", jobId);

    const rescuer = new ScriptedLlm(SCRIPT, "modele-de-test");
    const report = await runWorker(worker(rescuer), { jobId });
    expect(report.jobs.map((job) => job.outcome)).toEqual(["completed"]);
    // L'extraction, déjà enregistrée, n'est pas rejouée : aucun appel payant en double.
    expect(rescuer.calls.map((call) => call.step)).toEqual([
      "consolidate",
      "evaluate",
      "synthesize",
    ]);
    expect(await jobRow(jobId)).toMatchObject({ status: "succeeded", lease_count: 2 });

    // L'exécutant figé se réveille : son bail est perdu, il n'écrase rien.
    release?.();
    const late = await zombie;
    expect(late.jobs.map((job) => job.outcome)).toEqual(["lease_lost"]);
    expect((await readRow(analysisId)).status).toBe("completed");
    const { count } = await admin
      .from("usage_events")
      .select("*", { count: "exact", head: true })
      .eq("analysis_id", analysisId)
      .eq("event_type", "analysis_attempt");
    expect(count).toBe(1);
  });
});

describe("échecs", () => {
  it("planifie une nouvelle tentative après un incident passager, puis aboutit", async () => {
    const user = await createTestUser("moteur-passager");
    const analysisId = await extractedAnalysis(user, "dossier-a-passager.pdf");
    const { jobId } = await launch(user, analysisId);
    const usage = {
      inputTokens: 300,
      outputTokens: 0,
      cacheReadInputTokens: 0,
      cacheCreationInputTokens: 0,
    };
    const llm = new ScriptedLlm(
      {
        ...SCRIPT,
        evaluate: (request, call) =>
          call === 0 ? new LlmError("rate_limited", { usage }) : SCRIPT.evaluate!(request, call),
      },
      "modele-de-test",
    );

    const first = await runWorker(worker(llm), { jobId });
    expect(first.jobs.at(-1)?.outcome).toBe("retry_scheduled");
    const waiting = await jobRow(jobId);
    expect(waiting).toMatchObject({
      status: "queued",
      stage: "evaluate",
      stage_attempts: 1,
      retry_count: 1,
    });
    expect(new Date(waiting.next_run_at).getTime()).toBeGreaterThan(Date.now());
    expect((await readRow(analysisId)).status).toBe("analyzing");
    // Avant l'échéance, le traitement n'est pas repris.
    expect(await queue.claim("trop-tot", 120, 3, jobId)).toBeNull();

    await admin
      .from("analysis_jobs")
      .update({ next_run_at: new Date().toISOString() })
      .eq("id", jobId);
    const second = await runWorker(worker(llm), { jobId });
    expect(second.jobs.map((job) => job.outcome)).toEqual(["completed"]);
    // Extraction et consolidation ne sont pas rejouées ; seule l'évaluation est retentée.
    expect(llm.calls.map((call) => call.step)).toEqual([
      "extract",
      "consolidate",
      "evaluate",
      "evaluate",
      "synthesize",
    ]);

    const { data: events } = await admin
      .from("usage_events")
      .select("call_count, input_tokens, retry_count, outcome")
      .eq("analysis_id", analysisId)
      .eq("event_type", "analysis_attempt");
    // Les tokens de la tentative échouée sont comptés : 4 appels réussis + 1 échec.
    expect(events).toEqual([
      { call_count: 5, input_tokens: 4300, retry_count: 1, outcome: "completed" },
    ]);
  });

  it("abandonne après trois tentatives d'une même étape, sans boucle", async () => {
    const user = await createTestUser("moteur-epuise");
    const analysisId = await extractedAnalysis(user, "dossier-a-epuise.pdf");
    const { jobId } = await launch(user, analysisId);
    const llm = new ScriptedLlm(
      { ...SCRIPT, extract: () => new LlmError("overloaded") },
      "modele-de-test",
    );

    for (let attempt = 0; attempt < WORKER.maxStageAttempts; attempt += 1) {
      await admin
        .from("analysis_jobs")
        .update({ next_run_at: new Date().toISOString() })
        .eq("id", jobId);
      await runWorker(worker(llm), { jobId });
    }
    expect(llm.callsFor("extract")).toBe(WORKER.maxStageAttempts);
    expect(await jobRow(jobId)).toMatchObject({ status: "failed", error_code: "ai_unavailable" });
    expect(await readRow(analysisId)).toMatchObject({
      status: "failed",
      error_code: "ai_unavailable",
    });
    expect(await countRows("analysis_results", "analysis_id", analysisId)).toBe(0);
    // Plus rien à traiter : aucune relance automatique.
    await admin
      .from("analysis_jobs")
      .update({ next_run_at: new Date().toISOString() })
      .eq("id", jobId);
    expect(await queue.claim("apres-echec", 120, 3, jobId)).toBeNull();
  });

  it("échoue immédiatement sur une erreur permanente, puis autorise un nombre limité de relances", async () => {
    const user = await createTestUser("moteur-permanent");
    const analysisId = await extractedAnalysis(user, "dossier-a-permanent.pdf");

    for (let run = 1; run <= WORKER.maxRunsPerAnalysis; run += 1) {
      const { jobId, started } = await launch(user, analysisId);
      expect(started).toBe(true);
      const llm = new ScriptedLlm(SCRIPT, "modele-inexistant");
      llm.verifyError = new LlmError("model_not_found");
      const report = await runWorker(worker(llm), { jobId });

      expect(report.jobs.map((job) => job.outcome)).toEqual(["failed"]);
      // Aucun appel au modèle, aucune nouvelle tentative, aucun modèle de remplacement.
      expect(llm.calls).toEqual([]);
      expect(await jobRow(jobId)).toMatchObject({
        status: "failed",
        error_code: "model_not_found",
        retry_count: 0,
        run_number: run,
      });
      expect(await readRow(analysisId)).toMatchObject({
        status: "failed",
        error_code: "model_not_found",
      });
    }

    const refused = await launch(user, analysisId).catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(AppError);
    expect((refused as AppError).code).toBe("max_runs_reached");
    expect(await countRows("analysis_jobs", "analysis_id", analysisId)).toBe(
      WORKER.maxRunsPerAnalysis,
    );
    // Les échecs de l'analyse IA ne consomment pas d'analyse supplémentaire.
    expect((await getQuota(realDeps(), user.id)).used).toBe(1);
    // Le texte extrait est conservé : l'échec ne détruit pas le document.
    expect(await countRows("document_pages", "analysis_id", analysisId)).toBe(
      DOSSIER_A.pages.length,
    );
  });
});
