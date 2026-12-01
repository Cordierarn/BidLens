import { randomUUID } from "node:crypto";
import type { AnalysisJobStage } from "@/lib/analysis/status";
import type { AnalysisContext, AnalysisDataSource } from "@/lib/ai/pipeline";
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
} from "@/lib/ai/queue";
import type { CriteriaSnapshot } from "@/lib/ai/types";

type InternalJob = JobRow & {
  lease_owner: string | null;
  lease_expires_at: number | null;
  next_run_at: number;
  error_code: string | null;
};

/**
 * File d'attente en mémoire pour les tests unitaires. Elle reproduit les règles des fonctions
 * SQL (bail, expiration, tentatives, points de reprise) ; les mêmes scénarios sont vérifiés
 * sur PostgreSQL (tests/db/jobs.test.ts) et sur le vrai projet Supabase.
 */
export class MemoryJobQueue implements JobQueue, AnalysisDataSource {
  readonly jobs = new Map<string, InternalJob>();
  readonly steps = new Map<string, StepRecord[]>();
  readonly analyses = new Map<
    string,
    { status: string; error_code: string | null; context: AnalysisContext; userId: string }
  >();
  readonly finalized = new Map<string, FinalizePayload>();
  /** Horloge contrôlable : permet de faire expirer un bail sans attendre. */
  now = Date.now();

  addAnalysis(context: Omit<AnalysisContext, "criteria">, userId = randomUUID()) {
    this.analyses.set(context.analysisId, {
      status: "extracted",
      error_code: null,
      context: { ...context, criteria: null },
      userId,
    });
    return userId;
  }

  advance(ms: number) {
    this.now += ms;
  }

  async loadContext(analysisId: string) {
    return this.analyses.get(analysisId)?.context ?? null;
  }

  async enqueue(
    analysisId: string,
    userId: string,
    criteria: CriteriaSnapshot | null,
    maxRuns: number,
  ) {
    const analysis = this.analyses.get(analysisId);
    if (!analysis || analysis.userId !== userId)
      return { outcome: "not_found" as EnqueueOutcome, jobId: null };
    const existing = [...this.jobs.values()].filter((job) => job.analysis_id === analysisId);
    const active = existing.find((job) => job.status === "queued" || job.status === "running");
    if (active) return { outcome: "already_running" as EnqueueOutcome, jobId: active.id };
    if (!["extracted", "failed"].includes(analysis.status))
      return { outcome: "state_conflict" as EnqueueOutcome, jobId: null };
    if (existing.length >= maxRuns)
      return { outcome: "max_runs_reached" as EnqueueOutcome, jobId: null };
    analysis.status = "analyzing";
    analysis.error_code = null;
    analysis.context = { ...analysis.context, criteria };
    const job: InternalJob = {
      id: randomUUID(),
      analysis_id: analysisId,
      user_id: userId,
      run_number: existing.length + 1,
      status: "queued",
      stage: "prepare",
      stage_attempts: 0,
      lease_count: 0,
      retry_count: 0,
      failed_api_calls: 0,
      failed_input_tokens: 0,
      failed_output_tokens: 0,
      created_at: new Date(this.now).toISOString(),
      started_at: null,
      lease_owner: null,
      lease_expires_at: null,
      next_run_at: this.now,
      error_code: null,
    };
    this.jobs.set(job.id, job);
    this.steps.set(job.id, []);
    return { outcome: "enqueued" as EnqueueOutcome, jobId: job.id };
  }

  private fail(job: InternalJob, code: string) {
    job.status = "failed";
    job.error_code = code;
    job.lease_owner = null;
    job.lease_expires_at = null;
    const analysis = this.analyses.get(job.analysis_id);
    if (analysis && analysis.status === "analyzing") {
      analysis.status = "failed";
      analysis.error_code = code;
    }
  }

  async claim(
    worker: string,
    leaseSeconds: number,
    maxStageAttempts: number,
    jobId: string | null = null,
  ) {
    await Promise.resolve();
    for (const job of this.jobs.values()) {
      if (jobId && job.id !== jobId) continue;
      if (job.status !== "queued" && job.status !== "running") continue;
      if (job.next_run_at > this.now) continue;
      if (job.status === "running") {
        if ((job.lease_expires_at ?? 0) >= this.now) continue;
        job.stage_attempts += 1;
        if (job.stage_attempts >= maxStageAttempts) {
          this.fail(job, "processing_timeout");
          if (jobId) return null;
          continue;
        }
      }
      job.status = "running";
      job.lease_owner = worker;
      job.lease_expires_at = this.now + leaseSeconds * 1000;
      job.lease_count += 1;
      job.started_at ??= new Date(this.now).toISOString();
      return { ...job };
    }
    return null;
  }

  private held(jobId: string, worker: string): InternalJob | null {
    const job = this.jobs.get(jobId);
    return job && job.status === "running" && job.lease_owner === worker ? job : null;
  }

  async heartbeat(jobId: string, worker: string, leaseSeconds: number) {
    const job = this.held(jobId, worker);
    if (!job) return false;
    job.lease_expires_at = this.now + leaseSeconds * 1000;
    return true;
  }

  async loadSteps(jobId: string) {
    return structuredClone(this.steps.get(jobId) ?? []);
  }

  async completeStep(
    jobId: string,
    worker: string,
    key: string,
    output: object,
    metrics: StepMetrics,
    nextStage: AnalysisJobStage,
  ) {
    await Promise.resolve();
    const job = this.held(jobId, worker);
    if (!job) return "lease_lost" as CompleteStepOutcome;
    const steps = this.steps.get(jobId)!;
    job.stage = nextStage;
    job.stage_attempts = 0;
    if (steps.some((step) => step.key === key)) return "already_saved" as CompleteStepOutcome;
    steps.push(structuredClone({ key, output, metrics }));
    return "saved" as CompleteStepOutcome;
  }

  async failAttempt(
    jobId: string,
    worker: string,
    errorCode: string,
    retryable: boolean,
    retryDelaySeconds: number,
    maxStageAttempts: number,
    usage: { api_calls: number; input_tokens: number; output_tokens: number },
  ) {
    const job = this.held(jobId, worker);
    if (!job) return "lease_lost" as FailAttemptOutcome;
    job.failed_api_calls += usage.api_calls;
    job.failed_input_tokens += usage.input_tokens;
    job.failed_output_tokens += usage.output_tokens;
    if (retryable && job.stage_attempts + 1 < maxStageAttempts) {
      job.status = "queued";
      job.stage_attempts += 1;
      job.retry_count += 1;
      job.next_run_at = this.now + retryDelaySeconds * 1000;
      job.lease_owner = null;
      job.lease_expires_at = null;
      return "retry_scheduled" as FailAttemptOutcome;
    }
    job.stage_attempts += 1;
    this.fail(job, errorCode);
    return "failed" as FailAttemptOutcome;
  }

  async release(jobId: string, worker: string) {
    const job = this.held(jobId, worker);
    if (!job) return false;
    job.status = "queued";
    job.next_run_at = this.now;
    job.lease_owner = null;
    job.lease_expires_at = null;
    return true;
  }

  async finalize(jobId: string, worker: string, payload: FinalizePayload) {
    const job = this.jobs.get(jobId);
    if (!job) return "lease_lost" as FinalizeOutcome;
    if (job.status === "succeeded") return "already_completed" as FinalizeOutcome;
    if (!this.held(jobId, worker)) return "lease_lost" as FinalizeOutcome;
    const analysis = this.analyses.get(job.analysis_id);
    if (!analysis || analysis.status !== "analyzing") return "state_conflict" as FinalizeOutcome;
    analysis.status = "completed";
    job.status = "succeeded";
    job.stage = "finalize";
    job.lease_owner = null;
    job.lease_expires_at = null;
    this.finalized.set(job.analysis_id, structuredClone(payload));
    return "completed" as FinalizeOutcome;
  }
}
