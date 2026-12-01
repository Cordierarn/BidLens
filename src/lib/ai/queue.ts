import type { AnalysisJobStage, AnalysisJobStatus } from "@/lib/analysis/status";
import type { CriteriaSnapshot } from "./types";

/** File d'attente des analyses : contrat commun à l'implémentation Supabase et aux tests. */

export type JobRow = {
  id: string;
  analysis_id: string;
  user_id: string;
  run_number: number;
  status: AnalysisJobStatus;
  stage: AnalysisJobStage;
  stage_attempts: number;
  lease_count: number;
  retry_count: number;
  failed_api_calls: number;
  failed_input_tokens: number;
  failed_output_tokens: number;
  created_at: string;
  started_at: string | null;
};

export type StepMetrics = {
  model_name: string | null;
  api_calls: number;
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens: number;
  cache_creation_input_tokens: number;
  duration_ms: number;
};

export const NO_MODEL_METRICS = (durationMs: number): StepMetrics => ({
  model_name: null,
  api_calls: 0,
  input_tokens: 0,
  output_tokens: 0,
  cache_read_input_tokens: 0,
  cache_creation_input_tokens: 0,
  duration_ms: durationMs,
});

export type StepRecord = { key: string; output: unknown; metrics: StepMetrics };

export type EnqueueOutcome =
  "enqueued" | "already_running" | "max_runs_reached" | "state_conflict" | "not_found";
export type CompleteStepOutcome = "saved" | "already_saved" | "lease_lost";
export type FailAttemptOutcome = "retry_scheduled" | "failed" | "lease_lost";
export type FinalizeOutcome = "completed" | "already_completed" | "lease_lost" | "state_conflict";

export type FinalizePayload = {
  result: unknown;
  scoreBreakdown: unknown;
  citationStats: unknown;
  metrics: unknown;
  verdict: "GO" | "CLARIFY" | "NO_GO";
  /** Score enregistré sur l'analyse (0 si aucune dimension n'a pu être évaluée). */
  score: number;
  confidence: "low" | "medium" | "high";
  coverage: number;
  versions: { schema: string; prompt: string; scoring: string; model: string };
  usage: {
    processing_strategy: "single_call" | "batched";
    call_count: number;
    input_tokens: number;
    output_tokens: number;
    cache_read_input_tokens: number;
    cache_creation_input_tokens: number;
    duration_ms: number;
    page_count: number;
    estimated_cost_usd: number | null;
    pricing_version: string;
    retry_count: number;
    batch_count: number;
  };
};

export interface JobQueue {
  enqueue(
    analysisId: string,
    userId: string,
    criteria: CriteriaSnapshot | null,
    maxRuns: number,
  ): Promise<{ outcome: EnqueueOutcome; jobId: string | null }>;
  claim(
    worker: string,
    leaseSeconds: number,
    maxStageAttempts: number,
    jobId?: string | null,
  ): Promise<JobRow | null>;
  heartbeat(jobId: string, worker: string, leaseSeconds: number): Promise<boolean>;
  loadSteps(jobId: string): Promise<StepRecord[]>;
  completeStep(
    jobId: string,
    worker: string,
    key: string,
    output: object,
    metrics: StepMetrics,
    nextStage: AnalysisJobStage,
  ): Promise<CompleteStepOutcome>;
  failAttempt(
    jobId: string,
    worker: string,
    errorCode: string,
    retryable: boolean,
    retryDelaySeconds: number,
    maxStageAttempts: number,
    usage: { api_calls: number; input_tokens: number; output_tokens: number },
  ): Promise<FailAttemptOutcome>;
  release(jobId: string, worker: string): Promise<boolean>;
  finalize(jobId: string, worker: string, payload: FinalizePayload): Promise<FinalizeOutcome>;
}
