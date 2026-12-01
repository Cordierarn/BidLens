import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AnalysisResult } from "@/lib/ai/result";
import { SIMULATED_MODEL_NAME, SimulatedLlmClient } from "@/lib/ai/simulated-client";
import { runWorker } from "@/lib/ai/worker";
import { launchAnalysis } from "@/lib/analyses/launch";
import type { AnalysisRow } from "@/lib/analyses/types";
import { WORKER } from "@/lib/config/analysis";
import { AppError } from "@/lib/errors/app-error";
import { fullCriteria, pages } from "../support/ai-builders";
import { MemoryStore } from "../support/memory-backends";
import { MemoryJobQueue } from "../support/memory-queue";

const SEGMENTS = pages(
  "Objet : modernisation de la supervision de la station de pompage de Valfictif. Émetteur : Syndicat des eaux fictif.",
  "Le titulaire doit être certifié ISO 27001. Le titulaire doit maîtriser le protocole OPC UA.",
  "Date limite de remise des offres : 15 mars 2027 à 12h00. Pénalités de retard : 500 euros par jour calendaire.",
);

function row(id: string, userId: string): AnalysisRow {
  const now = new Date().toISOString();
  return {
    id,
    user_id: userId,
    title: "Dossier fictif",
    original_filename: "dossier.pdf",
    storage_path: `${userId}/${id}/dossier.pdf`,
    mime_type: "application/pdf",
    file_size_bytes: 1000,
    page_count: 3,
    locator_type: "page",
    extraction_version: "extract-1",
    status: "extracted",
    error_code: null,
    verdict: null,
    score: null,
    confidence: null,
    attempt_count: 1,
    processing_started_at: null,
    processing_heartbeat_at: null,
    created_at: now,
    updated_at: now,
    failed_at: null,
  };
}

let store: MemoryStore;
let queue: MemoryJobQueue;
let alice: string;
let analysisId: string;

beforeEach(() => {
  store = new MemoryStore();
  queue = new MemoryJobQueue();
  analysisId = randomUUID();
  alice = queue.addAnalysis({ analysisId, locatorType: "page", segments: SEGMENTS });
  store.rows.set(analysisId, row(analysisId, alice));
});

afterEach(() => {
  vi.unstubAllEnvs();
});

const deps = (criteria = fullCriteria()) => ({
  store,
  queue,
  criteria: async () => criteria,
});

describe("lancement d'une analyse", () => {
  it("met l'analyse en file et fige les critères de l'entreprise à cet instant", async () => {
    const launched = await launchAnalysis(deps(), alice, analysisId);
    expect(launched.started).toBe(true);
    expect(queue.jobs.get(launched.jobId)).toMatchObject({ status: "queued", stage: "prepare" });
    expect(queue.analyses.get(analysisId)?.context.criteria).toEqual(fullCriteria());
  });

  it("est idempotent : un second lancement renvoie le traitement en cours sans en créer un autre", async () => {
    const first = await launchAnalysis(deps(), alice, analysisId);
    const second = await launchAnalysis(
      deps(fullCriteria({ certifications: ["Autre"] })),
      alice,
      analysisId,
    );
    expect(second).toMatchObject({ jobId: first.jobId, started: false });
    expect(queue.jobs.size).toBe(1);
    // Les critères du traitement en cours ne sont pas remplacés.
    expect(queue.analyses.get(analysisId)?.context.criteria?.certifications).toEqual(["ISO 9001"]);
  });

  it("répond « introuvable » pour l'analyse d'un autre utilisateur, sans rien mettre en file", async () => {
    const bob = randomUUID();
    await expect(launchAnalysis(deps(), bob, analysisId)).rejects.toMatchObject({
      code: "analysis_not_found",
    });
    expect(queue.jobs.size).toBe(0);
  });

  it("refuse un document qui n'est pas prêt", async () => {
    queue.analyses.get(analysisId)!.status = "extracting";
    await expect(launchAnalysis(deps(), alice, analysisId)).rejects.toMatchObject({
      code: "analysis_not_ready",
    });
  });

  it("plafonne le nombre de lancements par analyse", async () => {
    for (let run = 0; run < WORKER.maxRunsPerAnalysis; run += 1) {
      const { jobId } = await launchAnalysis(deps(), alice, analysisId);
      queue.jobs.get(jobId)!.status = "failed";
      queue.analyses.get(analysisId)!.status = "failed";
    }
    const failure = await launchAnalysis(deps(), alice, analysisId).catch(
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(AppError);
    expect((failure as AppError).code).toBe("max_runs_reached");
  });
});

describe("client simulé de développement", () => {
  it("ne peut pas être instancié en production", () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(() => new SimulatedLlmClient()).toThrow(/production/);
  });

  it("fait tourner tout le pipeline et marque le résultat comme simulé", async () => {
    const { jobId } = await launchAnalysis(deps(), alice, analysisId);
    const report = await runWorker(
      { llm: new SimulatedLlmClient(), queue, data: queue, now: () => new Date(queue.now) },
      { jobId },
    );
    expect(report.jobs[0]?.outcome).toBe("completed");

    const payload = queue.finalized.get(analysisId)!;
    const result = payload.result as AnalysisResult;
    expect(result.simulated).toBe(true);
    expect(payload.metrics).toMatchObject({ model: SIMULATED_MODEL_NAME, simulated: true });
    // Aucun coût n'est attribué à une exécution qui n'a appelé aucun modèle.
    expect(
      (payload.metrics as { estimated_cost_usd: number | null }).estimated_cost_usd,
    ).toBeNull();
    // Même simulé, le résultat passe par la vérification réelle des citations.
    expect(result.stats.citations.produced).toBeGreaterThan(0);
    expect(result.stats.citations.rejected).toBe(0);
    expect(["GO", "CLARIFY", "NO_GO"]).toContain(result.verdict.value);
  });
});
