import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { JobQueue } from "@/lib/ai/queue";
import { parseCriteriaSnapshot } from "@/lib/ai/result";
import type { CriteriaSnapshot } from "@/lib/ai/types";
import type { AnalysisJobStage, AnalysisJobStatus } from "@/lib/analysis/status";
import { WORKER } from "@/lib/config/analysis";
import { AppError } from "@/lib/errors/app-error";
import { logger } from "@/lib/logger";
import type { AnalysisStore } from "./store";
import { toAnalysisView, type AnalysisView } from "./types";

export type JobView = {
  id: string;
  status: AnalysisJobStatus;
  stage: AnalysisJobStage;
  runNumber: number;
};

/** Critères internes de l'utilisateur, tels qu'il les a saisis ; `null` s'il n'en a pas. */
export async function loadCompanyCriteria(
  client: SupabaseClient,
  userId: string,
): Promise<CriteriaSnapshot | null> {
  const { data, error } = await client
    .from("company_criteria")
    .select(
      "expertise, certifications, technologies, excluded_sectors, geographic_scope, minimum_budget, maximum_budget, budget_currency, capacity_notes, minimum_lead_time_days",
    )
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error("criteria_unavailable", { cause: error });
  if (!data) return null;
  return parseCriteriaSnapshot({
    ...data,
    minimum_budget: data.minimum_budget === null ? null : Number(data.minimum_budget),
    maximum_budget: data.maximum_budget === null ? null : Number(data.maximum_budget),
  });
}

export async function getLatestJob(
  client: SupabaseClient,
  userId: string,
  analysisId: string,
): Promise<JobView | null> {
  const { data, error } = await client
    .from("analysis_jobs")
    .select("id, status, stage, run_number")
    .eq("analysis_id", analysisId)
    .eq("user_id", userId)
    .order("run_number", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error("job_unavailable", { cause: error });
  return data
    ? { id: data.id, status: data.status, stage: data.stage, runNumber: data.run_number }
    : null;
}

/**
 * Lance l'analyse IA d'un document extrait. Les critères de l'entreprise sont figés à cet
 * instant. Idempotent : relancer pendant qu'une analyse tourne renvoie le job en cours.
 */
export async function launchAnalysis(
  deps: {
    store: AnalysisStore;
    queue: JobQueue;
    criteria: (userId: string) => Promise<CriteriaSnapshot | null>;
  },
  userId: string,
  analysisId: string,
): Promise<{ analysis: AnalysisView; jobId: string; started: boolean }> {
  const row = await deps.store.findOwned(userId, analysisId);
  if (!row) throw new AppError("analysis_not_found");

  const snapshot = await deps.criteria(userId);
  const { outcome, jobId } = await deps.queue.enqueue(
    analysisId,
    userId,
    snapshot,
    WORKER.maxRunsPerAnalysis,
  );

  if (outcome === "not_found") throw new AppError("analysis_not_found");
  if (outcome === "max_runs_reached") throw new AppError("max_runs_reached");
  if (outcome === "state_conflict" || !jobId) throw new AppError("analysis_not_ready");

  if (outcome === "enqueued") {
    logger.info("analysis_launched", { analysisId, jobId, criteriaProvided: snapshot !== null });
  }
  const fresh = await deps.store.findOwned(userId, analysisId);
  return { analysis: toAnalysisView(fresh ?? row), jobId, started: outcome === "enqueued" };
}
