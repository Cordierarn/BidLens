import { randomUUID } from "node:crypto";
import { WORKER } from "@/lib/config/analysis";
import { logger } from "@/lib/logger";
import {
  buildFinalization,
  executeStep,
  nextStep,
  type AnalysisDataSource,
  type PipelineDeps,
} from "./pipeline";
import type { JobQueue, JobRow, StepRecord } from "./queue";
import { classifyFailure, retryDelayMs } from "./retry";

/**
 * Exécutant des analyses.
 *
 * Il prend un job sous bail, exécute les étapes manquantes en enregistrant un point de
 * reprise après chacune, prolonge son bail par battement, et rend la main quand son budget de
 * temps est épuisé. S'il disparaît, le bail expire et un autre exécutant reprend le job là où
 * il s'était arrêté. Rien, ici, ne dépend du navigateur.
 */

export type WorkerConfig = {
  leaseSeconds: number;
  heartbeatIntervalMs: number;
  maxStageAttempts: number;
  invocationBudgetMs: number;
  minTimeForModelStepMs: number;
};

export type WorkerDeps = PipelineDeps & {
  queue: JobQueue;
  data: AnalysisDataSource;
  config?: Partial<WorkerConfig>;
  /** Remplaçables dans les tests. */
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
  workerId?: string;
};

export type JobOutcome = "completed" | "failed" | "retry_scheduled" | "yielded" | "lease_lost";

export type WorkerReport = {
  workerId: string;
  jobs: {
    jobId: string;
    analysisId: string;
    outcome: JobOutcome;
    steps: string[];
    retryDelayMs?: number;
  }[];
  /** Vrai s'il reste du travail à reprendre (job rendu, ou nouvelle tentative programmée). */
  moreWork: boolean;
};

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function processJob(
  deps: WorkerDeps,
  config: WorkerConfig,
  workerId: string,
  job: JobRow,
  deadline: number,
): Promise<WorkerReport["jobs"][number]> {
  const report = {
    jobId: job.id,
    analysisId: job.analysis_id,
    outcome: "failed" as JobOutcome,
    steps: [] as string[],
  };
  const controller = new AbortController();
  let leaseLost = false;

  // Battement : prolonge le bail pendant les appels longs. Si le bail est perdu, l'appel en
  // cours est interrompu : un autre exécutant a repris le job.
  const heartbeat = setInterval(() => {
    deps.queue
      .heartbeat(job.id, workerId, config.leaseSeconds)
      .then((held) => {
        if (!held) {
          leaseLost = true;
          controller.abort();
        }
      })
      .catch(() => undefined); // incident passager : le battement suivant réessaiera
  }, config.heartbeatIntervalMs);

  try {
    const context = await deps.data.loadContext(job.analysis_id);
    if (!context) {
      await deps.queue.failAttempt(
        job.id,
        workerId,
        "analysis_not_ready",
        false,
        0,
        config.maxStageAttempts,
        {
          api_calls: 0,
          input_tokens: 0,
          output_tokens: 0,
        },
      );
      return report;
    }

    const state = new Map<string, StepRecord>(
      (await deps.queue.loadSteps(job.id)).map((record) => [record.key, record]),
    );

    for (;;) {
      if (leaseLost) return { ...report, outcome: "lease_lost" };
      const step = nextStep(state);

      if (!step) {
        const { payload } = buildFinalization(context, state, job, deps.now());
        const finalized = await deps.queue.finalize(job.id, workerId, payload);
        if (finalized === "completed" || finalized === "already_completed") {
          logger.info("analysis_completed", {
            analysisId: job.analysis_id,
            jobId: job.id,
            verdict: payload.verdict,
            score: payload.score,
            coverage: payload.coverage,
            model: payload.versions.model,
            calls: payload.usage.call_count,
            inputTokens: payload.usage.input_tokens,
            outputTokens: payload.usage.output_tokens,
            estimatedCostUsd: payload.usage.estimated_cost_usd,
            batches: payload.usage.batch_count,
            retries: payload.usage.retry_count,
            durationMs: payload.usage.duration_ms,
          });
          return { ...report, outcome: "completed" };
        }
        return { ...report, outcome: finalized === "lease_lost" ? "lease_lost" : "failed" };
      }

      // Pas assez de temps pour un appel au modèle : on rend le job plutôt que de risquer
      // d'être interrompu au milieu d'un appel payant.
      if (step.usesModel && deadline - Date.now() < config.minTimeForModelStepMs) {
        await deps.queue.release(job.id, workerId);
        return { ...report, outcome: "yielded" };
      }

      const { output, metrics } = await executeStep(
        deps,
        context,
        step,
        state,
        job,
        controller.signal,
      );
      const saved = await deps.queue.completeStep(
        job.id,
        workerId,
        step.key,
        output,
        metrics,
        step.nextStage,
      );
      if (saved === "lease_lost") return { ...report, outcome: "lease_lost" };
      if (saved === "already_saved") {
        // Un autre passage avait déjà enregistré cette étape : on repart de ce qui est en base.
        state.clear();
        for (const record of await deps.queue.loadSteps(job.id)) state.set(record.key, record);
      } else {
        state.set(step.key, { key: step.key, output, metrics });
      }
      report.steps.push(step.key);
      logger.info("analysis_step_completed", {
        analysisId: job.analysis_id,
        jobId: job.id,
        step: step.key,
        durationMs: metrics.duration_ms,
        inputTokens: metrics.input_tokens,
        outputTokens: metrics.output_tokens,
      });
    }
  } catch (error) {
    if (leaseLost) return { ...report, outcome: "lease_lost" };
    const failure = classifyFailure(error);
    const delay = failure.retryable
      ? retryDelayMs(job.stage_attempts + 1, {
          retryAfterMs: failure.retryAfterMs,
          random: deps.random,
        })
      : 0;
    const outcome = await deps.queue.failAttempt(
      job.id,
      workerId,
      failure.code,
      failure.retryable,
      Math.ceil(delay / 1000),
      config.maxStageAttempts,
      {
        api_calls: failure.usage ? 1 : 0,
        input_tokens: failure.usage?.inputTokens ?? 0,
        output_tokens: failure.usage?.outputTokens ?? 0,
      },
    );
    logger.warn(
      "analysis_step_failed",
      {
        analysisId: job.analysis_id,
        jobId: job.id,
        code: failure.code,
        retryable: failure.retryable,
        outcome,
      },
      error,
    );
    if (outcome === "lease_lost") return { ...report, outcome: "lease_lost" };
    return outcome === "retry_scheduled"
      ? { ...report, outcome, retryDelayMs: delay }
      : { ...report, outcome: "failed" };
  } finally {
    clearInterval(heartbeat);
  }
}

/**
 * Traite les jobs disponibles dans la limite du budget de temps de l'invocation.
 *
 * @param options.jobId ne traiter que ce job (déclenchement immédiat après un lancement)
 */
export async function runWorker(
  deps: WorkerDeps,
  options: { jobId?: string } = {},
): Promise<WorkerReport> {
  const config: WorkerConfig = { ...WORKER, ...deps.config };
  const workerId = deps.workerId ?? `worker-${randomUUID()}`;
  const sleep = deps.sleep ?? defaultSleep;
  const deadline = Date.now() + config.invocationBudgetMs;
  const report: WorkerReport = { workerId, jobs: [], moreWork: false };

  for (;;) {
    const job = await deps.queue.claim(
      workerId,
      config.leaseSeconds,
      config.maxStageAttempts,
      options.jobId ?? null,
    );
    if (!job) break;

    const result = await processJob(deps, config, workerId, job, deadline);
    report.jobs.push(result);

    if (result.outcome === "yielded") {
      report.moreWork = true;
      break;
    }
    if (result.outcome === "retry_scheduled") {
      const delay = result.retryDelayMs ?? 0;
      // Attente courte : on patiente et on reprend dans la même invocation. Sinon, la reprise
      // est laissée au déclencheur périodique.
      if (deadline - Date.now() - delay > config.minTimeForModelStepMs) {
        await sleep(delay);
        continue;
      }
      report.moreWork = true;
      break;
    }
    if (Date.now() >= deadline) break;
  }
  return report;
}
