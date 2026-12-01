import type { LlmClient } from "@/lib/ai/llm";
import type { AnalysisMetrics } from "@/lib/ai/pipeline";
import type { AnalysisResult } from "@/lib/ai/result";
import { runWorker } from "@/lib/ai/worker";
import { WORKER } from "@/lib/config/analysis";
import { MemoryJobQueue } from "../support/memory-queue";
import { BENCHMARK_TODAY, pageText, type Dossier } from "./dataset";
import { scoreDossier, type RunRecord } from "./metrics";

const realSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Analyse un dossier avec le pipeline réel (étapes, vérification des citations, scoring,
 * reprises), sur une file d'attente en mémoire. Seul le client du modèle est fourni par
 * l'appelant : vrai modèle pour une mesure, client simulé pour valider la plomberie.
 */
export async function runDossier(
  llm: LlmClient,
  dossier: Dossier,
  run: number,
  options: { sleep?: (ms: number) => Promise<void> } = {},
): Promise<RunRecord & { result: AnalysisResult | null }> {
  const queue = new MemoryJobQueue();
  const sleep = options.sleep ?? realSleep;
  const analysisId = `benchmark-${dossier.id}-${run}`;
  const userId = queue.addAnalysis({
    analysisId,
    locatorType: "page",
    segments: dossier.pages.map((lines, index) => ({ number: index + 1, text: pageText(lines) })),
  });
  const { jobId } = await queue.enqueue(analysisId, userId, dossier.criteria, 1);
  if (!jobId) throw new Error(`mise en file impossible pour le dossier ${dossier.id}`);

  // Date du jour figée : les délais de réponse sont calculés par rapport à la date du jeu.
  const now = () => new Date(`${BENCHMARK_TODAY}T09:00:00Z`);
  for (let invocation = 0; invocation < 12; invocation += 1) {
    queue.now = Date.now();
    await runWorker(
      {
        llm,
        queue,
        data: queue,
        now,
        sleep: async (ms) => {
          await sleep(ms);
          queue.now = Date.now();
        },
      },
      { jobId },
    );
    const job = queue.jobs.get(jobId);
    if (!job || job.status === "succeeded" || job.status === "failed") break;
    // Reprise planifiée au-delà de l'invocation : on attend l'échéance, comme le ferait le
    // déclencheur périodique.
    await sleep(Math.max(0, job.next_run_at - Date.now()));
  }

  const job = queue.jobs.get(jobId);
  const payload = queue.finalized.get(analysisId);
  if (!payload || job?.status !== "succeeded") {
    return {
      dossier: dossier.id,
      run,
      score: null,
      error: job?.error_code ?? "analyse non terminée",
      metrics: null,
      result: null,
    };
  }
  const result = payload.result as AnalysisResult;
  return {
    dossier: dossier.id,
    run,
    score: scoreDossier(dossier, result),
    error: null,
    metrics: payload.metrics as AnalysisMetrics,
    result,
  };
}

export const BENCHMARK_MAX_RUNS_PER_ANALYSIS = WORKER.maxRunsPerAnalysis;
