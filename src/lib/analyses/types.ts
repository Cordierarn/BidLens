import { ANALYSIS_MAX_ATTEMPTS, type AnalysisStatus } from "@/lib/analysis/status";
import { formatFromFilename } from "@/lib/documents/filename";
import { formatFromMime, type DocumentFormat } from "@/lib/documents/formats";
import { isErrorCode, userMessage } from "@/lib/errors/app-error";

/** Ligne de la table `analyses` (colonnes utilisées par l'application). */
export type AnalysisRow = {
  id: string;
  user_id: string;
  title: string;
  original_filename: string;
  storage_path: string;
  mime_type: string | null;
  file_size_bytes: number | null;
  page_count: number | null;
  locator_type: "page" | "section" | null;
  extraction_version: string | null;
  status: AnalysisStatus;
  error_code: string | null;
  verdict: "GO" | "NO_GO" | "CLARIFY" | null;
  score: number | null;
  confidence: "low" | "medium" | "high" | null;
  attempt_count: number;
  processing_started_at: string | null;
  processing_heartbeat_at: string | null;
  created_at: string;
  updated_at: string;
  failed_at: string | null;
};

export const ANALYSIS_COLUMNS =
  "id, user_id, title, original_filename, storage_path, mime_type, file_size_bytes, page_count, " +
  "locator_type, extraction_version, status, error_code, verdict, score, confidence, attempt_count, " +
  "processing_started_at, " +
  "processing_heartbeat_at, created_at, updated_at, failed_at";

/**
 * Erreurs après lesquelles le même fichier peut être retraité : incidents de traitement, pas
 * défauts du document. Dans tous les autres cas le fichier a été supprimé.
 */
export const RETRYABLE_ERROR_CODES: ReadonlySet<string> = new Set([
  "extraction_failed",
  "extraction_timeout",
  "processing_timeout",
  "storage_unavailable",
]);

/** Relance du traitement documentaire : l'échec précède la fin de l'extraction. */
export function isRetryable(
  row: Pick<AnalysisRow, "status" | "error_code" | "attempt_count" | "mime_type" | "page_count">,
): boolean {
  return (
    row.status === "failed" &&
    row.error_code !== null &&
    RETRYABLE_ERROR_CODES.has(row.error_code) &&
    row.mime_type !== null &&
    row.page_count === null &&
    row.attempt_count < ANALYSIS_MAX_ATTEMPTS
  );
}

/** Échecs de l'analyse IA après lesquels un nouveau lancement n'a aucune chance d'aboutir. */
export const NON_RELAUNCHABLE_ERROR_CODES: ReadonlySet<string> = new Set([
  "analysis_too_large",
  "analysis_budget_exceeded",
  "model_refused",
  "max_runs_reached",
]);

/**
 * Relance de l'analyse IA : le texte est déjà extrait, seule l'analyse a échoué. Le nombre de
 * lancements est plafonné en base.
 */
export function canRelaunchAnalysis(
  row: Pick<AnalysisRow, "status" | "error_code" | "page_count">,
): boolean {
  return (
    row.status === "failed" &&
    row.page_count !== null &&
    row.error_code !== null &&
    !NON_RELAUNCHABLE_ERROR_CODES.has(row.error_code)
  );
}

/** Représentation renvoyée au navigateur : aucun chemin de stockage, aucun détail technique. */
export type AnalysisView = {
  id: string;
  title: string;
  originalFilename: string;
  format: DocumentFormat | null;
  sizeBytes: number | null;
  status: AnalysisStatus;
  segmentCount: number | null;
  locatorType: "page" | "section" | null;
  extractionVersion: string | null;
  error: { code: string; message: string } | null;
  retryable: boolean;
  /** L'analyse IA peut être lancée (document prêt) ou relancée (échec de l'analyse). */
  canAnalyze: boolean;
  verdict: "GO" | "NO_GO" | "CLARIFY" | null;
  score: number | null;
  confidence: "low" | "medium" | "high" | null;
  createdAt: string;
  updatedAt: string;
};

export function toAnalysisView(row: AnalysisRow): AnalysisView {
  const code = row.status === "failed" ? row.error_code : null;
  return {
    id: row.id,
    title: row.title,
    originalFilename: row.original_filename,
    format: formatFromMime(row.mime_type) ?? formatFromFilename(row.storage_path),
    sizeBytes: row.file_size_bytes,
    status: row.status,
    segmentCount: row.page_count,
    locatorType: row.locator_type,
    extractionVersion: row.extraction_version,
    error: code
      ? { code: isErrorCode(code) ? code : "unexpected", message: userMessage(code) }
      : null,
    retryable: isRetryable(row),
    canAnalyze: row.status === "extracted" || canRelaunchAnalysis(row),
    verdict: row.verdict,
    score: row.score,
    confidence: row.confidence,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export type QuotaState = { used: number; limit: number; remaining: number; exhausted: boolean };

export function quotaState(used: number, limit: number): QuotaState {
  const remaining = Math.max(0, limit - used);
  return { used, limit, remaining, exhausted: remaining === 0 };
}
