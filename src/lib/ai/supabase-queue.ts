import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AnalysisJobStage } from "@/lib/analysis/status";
import { parseCriteriaSnapshot } from "./result";
import type {
  CompleteStepOutcome,
  EnqueueOutcome,
  FailAttemptOutcome,
  FinalizeOutcome,
  FinalizePayload,
  JobQueue,
  JobRow,
  StepMetrics,
  StepRecord,
} from "./queue";
import type { AnalysisContext, AnalysisDataSource } from "./pipeline";
import type { CriteriaSnapshot } from "./types";

export class QueueError extends Error {
  constructor(operation: string, options?: { cause?: unknown }) {
    super(`queue_error:${operation}`, options);
    this.name = "QueueError";
  }
}

/** File d'attente dans PostgreSQL : chaque opération est une fonction SQL atomique. */
export class SupabaseJobQueue implements JobQueue {
  /** @param client client administrateur (clé secrète) */
  constructor(private readonly client: SupabaseClient) {}

  private async rpc<T>(name: string, args: Record<string, unknown>): Promise<T> {
    const { data, error } = await this.client.rpc(name, args);
    if (error) throw new QueueError(name, { cause: error });
    return data as T;
  }

  async enqueue(
    analysisId: string,
    userId: string,
    criteria: CriteriaSnapshot | null,
    maxRuns: number,
  ) {
    const result = await this.rpc<{ outcome: EnqueueOutcome; job_id?: string }>(
      "enqueue_analysis_job",
      {
        p_analysis_id: analysisId,
        p_user_id: userId,
        p_criteria_snapshot: criteria,
        p_max_runs: maxRuns,
      },
    );
    return { outcome: result.outcome, jobId: result.job_id ?? null };
  }

  async claim(
    worker: string,
    leaseSeconds: number,
    maxStageAttempts: number,
    jobId: string | null = null,
  ) {
    const rows = await this.rpc<JobRow[]>("claim_analysis_job", {
      p_worker: worker,
      p_lease_seconds: leaseSeconds,
      p_max_stage_attempts: maxStageAttempts,
      p_job_id: jobId,
    });
    return rows[0] ?? null;
  }

  heartbeat(jobId: string, worker: string, leaseSeconds: number) {
    return this.rpc<boolean>("heartbeat_analysis_job", {
      p_job_id: jobId,
      p_worker: worker,
      p_lease_seconds: leaseSeconds,
    });
  }

  async loadSteps(jobId: string): Promise<StepRecord[]> {
    const { data, error } = await this.client
      .from("analysis_job_steps")
      .select(
        "step_key, output, model_name, api_calls, input_tokens, output_tokens, cache_read_input_tokens, cache_creation_input_tokens, duration_ms",
      )
      .eq("job_id", jobId)
      .order("created_at");
    if (error) throw new QueueError("loadSteps", { cause: error });
    return (data ?? []).map((row) => ({
      key: row.step_key as string,
      output: row.output,
      metrics: {
        model_name: row.model_name as string | null,
        api_calls: row.api_calls as number,
        input_tokens: row.input_tokens as number,
        output_tokens: row.output_tokens as number,
        cache_read_input_tokens: row.cache_read_input_tokens as number,
        cache_creation_input_tokens: row.cache_creation_input_tokens as number,
        duration_ms: row.duration_ms as number,
      },
    }));
  }

  completeStep(
    jobId: string,
    worker: string,
    key: string,
    output: object,
    metrics: StepMetrics,
    nextStage: AnalysisJobStage,
  ) {
    return this.rpc<CompleteStepOutcome>("complete_job_step", {
      p_job_id: jobId,
      p_worker: worker,
      p_step_key: key,
      p_output: output,
      p_metrics: metrics,
      p_next_stage: nextStage,
    });
  }

  failAttempt(
    jobId: string,
    worker: string,
    errorCode: string,
    retryable: boolean,
    retryDelaySeconds: number,
    maxStageAttempts: number,
    usage: { api_calls: number; input_tokens: number; output_tokens: number },
  ) {
    return this.rpc<FailAttemptOutcome>("fail_job_attempt", {
      p_job_id: jobId,
      p_worker: worker,
      p_error_code: errorCode,
      p_retryable: retryable,
      p_retry_delay_seconds: retryDelaySeconds,
      p_max_stage_attempts: maxStageAttempts,
      p_usage: usage,
    });
  }

  release(jobId: string, worker: string) {
    return this.rpc<boolean>("release_analysis_job", { p_job_id: jobId, p_worker: worker });
  }

  finalize(jobId: string, worker: string, payload: FinalizePayload) {
    return this.rpc<FinalizeOutcome>("finalize_analysis_job", {
      p_job_id: jobId,
      p_worker: worker,
      p_result: payload.result,
      p_score_breakdown: payload.scoreBreakdown,
      p_citation_stats: payload.citationStats,
      p_metrics: payload.metrics,
      p_verdict: payload.verdict,
      p_score: payload.score,
      p_confidence: payload.confidence,
      p_coverage: payload.coverage,
      p_versions: payload.versions,
      p_usage: payload.usage,
    });
  }
}

/** Lecture du contexte d'une analyse : texte extrait et critères figés au lancement. */
export class SupabaseAnalysisData implements AnalysisDataSource {
  constructor(private readonly client: SupabaseClient) {}

  async loadContext(analysisId: string): Promise<AnalysisContext | null> {
    const { data: analysis, error } = await this.client
      .from("analyses")
      .select("id, locator_type, criteria_snapshot")
      .eq("id", analysisId)
      .maybeSingle();
    if (error) throw new QueueError("loadContext", { cause: error });
    if (!analysis || !analysis.locator_type) return null;

    const { data: pages, error: pagesError } = await this.client
      .from("document_pages")
      .select("page_number, extracted_text")
      .eq("analysis_id", analysisId)
      .order("page_number");
    if (pagesError) throw new QueueError("loadContext.pages", { cause: pagesError });

    return {
      analysisId,
      locatorType: analysis.locator_type as "page" | "section",
      criteria: parseCriteriaSnapshot(analysis.criteria_snapshot),
      segments: (pages ?? []).map((page) => ({
        number: page.page_number as number,
        text: page.extracted_text as string,
      })),
    };
  }
}
