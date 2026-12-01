/**
 * Statuts d'une analyse et transitions autorisées.
 *
 * Source de vérité applicative, dupliquée volontairement en base (trigger
 * `enforce_analysis_update`, fonction `is_allowed_analysis_transition`) pour qu'aucun chemin de
 * code ne puisse produire un état incohérent. Les tests `tests/db/transitions.test.ts`
 * vérifient que les deux définitions restent identiques.
 *
 * `extracted` est un état de repos : le texte est extrait et l'analyse IA n'a pas commencé.
 */

export const ANALYSIS_STATUSES = [
  "pending_upload",
  "uploaded",
  "extracting",
  "extracted",
  "analyzing",
  "completed",
  "failed",
] as const;

export type AnalysisStatus = (typeof ANALYSIS_STATUSES)[number];

export const ANALYSIS_VERDICTS = ["GO", "NO_GO", "CLARIFY"] as const;
export type AnalysisVerdict = (typeof ANALYSIS_VERDICTS)[number];

export const CONFIDENCE_LEVELS = ["low", "medium", "high"] as const;
export type ConfidenceLevel = (typeof CONFIDENCE_LEVELS)[number];

/** Doit rester égal à la fonction SQL `analysis_max_attempts()`. */
export const ANALYSIS_MAX_ATTEMPTS = 3;

export const ANALYSIS_TRANSITIONS: Readonly<Record<AnalysisStatus, readonly AnalysisStatus[]>> = {
  pending_upload: ["uploaded", "failed"],
  uploaded: ["extracting", "failed"],
  extracting: ["extracted", "failed"],
  extracted: ["analyzing", "failed"],
  analyzing: ["completed", "failed"],
  completed: [],
  failed: ["uploaded", "extracted"],
};

/** Étapes d'un job d'analyse IA, dans l'ordre. Identiques à l'enum SQL `analysis_job_stage`. */
export const ANALYSIS_JOB_STAGES = [
  "prepare",
  "extract_facts",
  "verify_citations",
  "consolidate",
  "evaluate",
  "score",
  "synthesize",
  "finalize",
] as const;
export type AnalysisJobStage = (typeof ANALYSIS_JOB_STAGES)[number];

export const ANALYSIS_JOB_STATUSES = ["queued", "running", "succeeded", "failed"] as const;
export type AnalysisJobStatus = (typeof ANALYSIS_JOB_STATUSES)[number];

export function isAnalysisStatus(value: unknown): value is AnalysisStatus {
  return typeof value === "string" && (ANALYSIS_STATUSES as readonly string[]).includes(value);
}

export function canTransition(from: AnalysisStatus, to: AnalysisStatus): boolean {
  return ANALYSIS_TRANSITIONS[from].includes(to);
}

/** Un traitement est en cours : un seul exécutant doit détenir l'analyse. */
export function isProcessing(status: AnalysisStatus): boolean {
  return status === "extracting" || status === "analyzing";
}

/** L'analyse ne changera plus sans action explicite de l'utilisateur. */
export function isSettled(status: AnalysisStatus): boolean {
  return status === "completed" || status === "failed";
}

export type RetryState = {
  status: AnalysisStatus;
  attemptCount: number;
  /** Le fichier a passé la validation serveur (type réel et taille connus). */
  hasValidatedFile: boolean;
};

/**
 * Une analyse échouée peut être relancée si son fichier a été validé (sinon il a été supprimé)
 * et si le nombre maximal de tentatives n'est pas atteint.
 */
export function canRetry(state: RetryState): boolean {
  return (
    state.status === "failed" &&
    state.hasValidatedFile &&
    state.attemptCount < ANALYSIS_MAX_ATTEMPTS
  );
}

export type ActivityState = {
  status: AnalysisStatus;
  createdAt: Date;
  processingStartedAt: Date | null;
  processingHeartbeatAt: Date | null;
};

export type StallTimeouts = {
  /** Durée sans signe d'activité au-delà de laquelle un traitement est considéré bloqué. */
  processingMs: number;
  /** Délai maximal entre la création de l'analyse et la réception d'un fichier valide. */
  pendingUploadMs: number;
};

export type StallReason = "processing_timeout" | "upload_expired";

/**
 * Détecte une analyse bloquée. Même règle que les fonctions SQL `fail_stalled_analyses` et
 * `fail_expired_uploads` ; renvoie le code d'erreur stable à appliquer, ou `null`.
 */
export function detectStall(
  state: ActivityState,
  now: Date,
  timeouts: StallTimeouts,
): StallReason | null {
  if (isProcessing(state.status)) {
    const lastActivity = state.processingHeartbeatAt ?? state.processingStartedAt;
    if (lastActivity && now.getTime() - lastActivity.getTime() > timeouts.processingMs) {
      return "processing_timeout";
    }
    return null;
  }
  if (
    state.status === "pending_upload" &&
    now.getTime() - state.createdAt.getTime() > timeouts.pendingUploadMs
  ) {
    return "upload_expired";
  }
  return null;
}
