import "server-only";
import { randomUUID } from "node:crypto";
import { ANALYSIS_MAX_ATTEMPTS } from "@/lib/analysis/status";
import { extractDocument } from "@/lib/documents/extract";
import {
  buildStoragePath,
  cleanOriginalFilename,
  formatFromFilename,
  safeStorageFilename,
  titleFromFilename,
} from "@/lib/documents/filename";
import {
  DocumentRejection,
  ExtractionTimeout,
  MIME_BY_FORMAT,
  type DocumentFormat,
} from "@/lib/documents/formats";
import { folderOf, StorageUnavailableError, type DocumentStorage } from "@/lib/documents/storage";
import { inspectDocument } from "@/lib/documents/validate";
import { AppError, type ErrorCode } from "@/lib/errors/app-error";
import { logger } from "@/lib/logger";
import type { AnalysisStore } from "./store";
import {
  isRetryable,
  quotaState,
  toAnalysisView,
  type AnalysisRow,
  type AnalysisView,
  type QuotaState,
} from "./types";

export type AnalysisLimits = {
  maxUploadBytes: number;
  freeAnalysesPerAccount: number;
  maxInFlightAnalyses: number;
  maxCreationsPerHour: number;
  processingStallTimeoutMs: number;
  pendingUploadTimeoutMs: number;
};

export type AnalysisDeps = {
  store: AnalysisStore;
  storage: DocumentStorage;
  limits: AnalysisLimits;
  now?: () => Date;
  /** Remplaçable dans les tests pour simuler un incident d'extraction. */
  extract?: typeof extractDocument;
};

export type UploadInstructions = {
  /** URL d'envoi signée et temporaire, liée au chemin imposé par le serveur. */
  url: string;
  /** Type à déclarer lors de l'envoi, déduit par le serveur (jamais celui du navigateur). */
  contentType: string;
};

export type CreateAnalysisResult = {
  analysis: AnalysisView;
  /** `null` si le fichier de cette analyse a déjà été reçu : passer directement à la confirmation. */
  upload: UploadInstructions | null;
};

const now = (deps: AnalysisDeps) => (deps.now ?? (() => new Date()))();

function asAppError(error: unknown): never {
  if (error instanceof StorageUnavailableError)
    throw new AppError("storage_unavailable", { cause: error });
  throw error;
}

export async function getQuota(deps: AnalysisDeps, userId: string): Promise<QuotaState> {
  return quotaState(await deps.store.countQuotaUsed(userId), deps.limits.freeAnalysesPerAccount);
}

export async function getAnalysis(
  deps: AnalysisDeps,
  userId: string,
  analysisId: string,
): Promise<AnalysisView> {
  const row = await deps.store.findOwned(userId, analysisId);
  if (!row) throw new AppError("analysis_not_found");
  return toAnalysisView(row);
}

/**
 * Crée une analyse en `pending_upload` et l'autorisation d'envoi associée.
 *
 * Le serveur choisit l'identifiant, le nom sûr et le chemin de stockage. Les informations du
 * navigateur (nom, taille) ne servent qu'à refuser tôt les demandes manifestement invalides.
 * Appel répété pour le même fichier : la même analyse est renvoyée, sans doublon.
 */
export async function createAnalysis(
  deps: AnalysisDeps,
  userId: string,
  input: { filename: string; sizeBytes: number },
): Promise<CreateAnalysisResult> {
  const originalFilename = cleanOriginalFilename(input.filename);
  const format = formatFromFilename(originalFilename);
  if (!format) throw new AppError("file_type_invalid");
  if (!Number.isSafeInteger(input.sizeBytes) || input.sizeBytes <= 0)
    throw new AppError("file_empty");
  if (input.sizeBytes > deps.limits.maxUploadBytes) throw new AppError("file_too_large");

  const quota = await getQuota(deps, userId);
  if (quota.exhausted) throw new AppError("quota_exceeded");

  const current = now(deps);
  const pendingSince = new Date(current.getTime() - deps.limits.pendingUploadTimeoutMs);

  let row = await deps.store.findPendingByFilename(userId, originalFilename, pendingSince);

  if (!row) {
    if ((await deps.store.countInFlight(userId)) >= deps.limits.maxInFlightAnalyses) {
      throw new AppError("too_many_pending");
    }
    const hourAgo = new Date(current.getTime() - 60 * 60 * 1000);
    if ((await deps.store.countCreatedSince(userId, hourAgo)) >= deps.limits.maxCreationsPerHour) {
      throw new AppError("rate_limited");
    }

    const id = randomUUID();
    const inserted = await deps.store.insertPending({
      id,
      userId,
      title: titleFromFilename(originalFilename),
      originalFilename,
      storagePath: buildStoragePath(userId, id, safeStorageFilename(originalFilename, format)),
    });
    if (inserted === "duplicate") {
      // Création simultanée (double clic, requête rejouée) : on réutilise l'analyse gagnante.
      row = await deps.store.findPendingByFilename(userId, originalFilename, new Date(0));
      if (!row) throw new AppError("too_many_pending");
    } else {
      row = inserted;
      logger.info("analysis_created", { analysisId: row.id, userId, format });
    }
  }

  try {
    const existing = await deps.storage.stat(row.storage_path);
    if (existing) return { analysis: toAnalysisView(row), upload: null };
    const signed = await deps.storage.createSignedUpload(row.storage_path);
    return {
      analysis: toAnalysisView(row),
      upload: { url: signed.signedUrl, contentType: MIME_BY_FORMAT[format] },
    };
  } catch (error) {
    return asAppError(error);
  }
}

/** Supprime le fichier puis marque l'analyse en échec définitif. Aucun contenu n'est conservé. */
async function rejectDocument(
  deps: AnalysisDeps,
  row: AnalysisRow,
  code: ErrorCode,
): Promise<AnalysisRow> {
  try {
    await deps.storage.removeFolder(folderOf(row.storage_path));
  } catch (error) {
    // L'analyse est marquée en échec malgré tout ; le fichier sera supprimé avec l'analyse.
    logger.error("storage_cleanup_failed", { analysisId: row.id, code }, error);
  }
  const failed = await deps.store.transition(
    row.user_id,
    row.id,
    ["pending_upload", "uploaded", "extracting"],
    { status: "failed", error_code: code },
  );
  logger.info("document_rejected", { analysisId: row.id, code });
  return failed ?? (await reload(deps, row));
}

async function failProcessing(
  deps: AnalysisDeps,
  row: AnalysisRow,
  code: ErrorCode,
  cause?: unknown,
): Promise<AnalysisRow> {
  logger.error("extraction_incident", { analysisId: row.id, code }, cause);
  const failed = await deps.store.transition(row.user_id, row.id, ["uploaded", "extracting"], {
    status: "failed",
    error_code: code,
  });
  return failed ?? (await reload(deps, row));
}

async function reload(deps: AnalysisDeps, row: AnalysisRow): Promise<AnalysisRow> {
  const fresh = await deps.store.findOwned(row.user_id, row.id);
  if (!fresh) throw new AppError("analysis_not_found");
  return fresh;
}

function inspect(deps: AnalysisDeps, row: AnalysisRow, bytes: Uint8Array) {
  return inspectDocument(bytes, {
    maxBytes: deps.limits.maxUploadBytes,
    expectedFormat: formatFromFilename(row.storage_path),
  });
}

/** Valide le fichier reçu : `pending_upload` -> `uploaded`, ou rejet définitif. */
async function validateUpload(
  deps: AnalysisDeps,
  row: AnalysisRow,
): Promise<{ row: AnalysisRow; bytes: Uint8Array | null; format: DocumentFormat | null }> {
  let bytes: Uint8Array;
  try {
    const stat = await deps.storage.stat(row.storage_path);
    // Rien n'a été reçu : l'état reste inchangé, le navigateur peut reprendre l'envoi.
    if (!stat) throw new AppError("file_missing");
    if (stat.sizeBytes === 0)
      return { row: await rejectDocument(deps, row, "file_empty"), bytes: null, format: null };
    if (stat.sizeBytes > deps.limits.maxUploadBytes) {
      return { row: await rejectDocument(deps, row, "file_too_large"), bytes: null, format: null };
    }
    bytes = await deps.storage.download(row.storage_path);
  } catch (error) {
    return asAppError(error);
  }

  let inspection;
  try {
    inspection = inspect(deps, row, bytes);
  } catch (error) {
    if (error instanceof DocumentRejection) {
      return { row: await rejectDocument(deps, row, error.code), bytes: null, format: null };
    }
    throw error;
  }

  const uploaded = await deps.store.transition(row.user_id, row.id, ["pending_upload"], {
    status: "uploaded",
    mime_type: inspection.mimeType,
    file_size_bytes: inspection.sizeBytes,
  });
  logger.info("document_validated", {
    analysisId: row.id,
    format: inspection.format,
    sizeBytes: inspection.sizeBytes,
    hasEmbeddedObjects: inspection.hasEmbeddedObjects,
  });
  // `null` : une autre requête a déjà validé ce fichier ; on repart de l'état réel.
  return { row: uploaded ?? (await reload(deps, row)), bytes, format: inspection.format };
}

/** Extrait le document : `uploaded` -> `extracting` -> `extracted`, ou échec. */
async function runExtraction(
  deps: AnalysisDeps,
  row: AnalysisRow,
  known: { bytes: Uint8Array | null; format: DocumentFormat | null },
): Promise<AnalysisRow> {
  // Prise en charge exclusive : une seule requête peut faire passer l'analyse en `extracting`.
  const claimed = await deps.store.transition(row.user_id, row.id, ["uploaded"], {
    status: "extracting",
  });
  if (!claimed) return reload(deps, row);

  const startedAt = Date.now();
  let bytes = known.bytes;
  let format = known.format;

  try {
    if (!bytes || !format) {
      // Reprise ou relance : le fichier est relu et revalidé intégralement.
      const stat = await deps.storage.stat(claimed.storage_path);
      if (!stat) return rejectDocument(deps, claimed, "file_missing");
      bytes = await deps.storage.download(claimed.storage_path);
      format = inspect(deps, claimed, bytes).format;
    }

    const result = await (deps.extract ?? extractDocument)(bytes, format);

    const outcome = await deps.store.completeExtraction({
      userId: claimed.user_id,
      analysisId: claimed.id,
      segments: result.segments,
      locatorType: result.locatorType,
      extractionVersion: result.extractionVersion,
      quotaLimit: deps.limits.freeAnalysesPerAccount,
    });

    if (outcome === "quota_exceeded") return rejectDocument(deps, claimed, "quota_exceeded");
    if (outcome === "extracted") {
      logger.info("document_extracted", {
        analysisId: claimed.id,
        format,
        segments: result.segments.length,
        totalChars: result.stats.totalChars,
        durationMs: Date.now() - startedAt,
        attempt: claimed.attempt_count,
      });
    }
    return reload(deps, claimed);
  } catch (error) {
    if (error instanceof DocumentRejection) return rejectDocument(deps, claimed, error.code);
    if (error instanceof ExtractionTimeout)
      return failProcessing(deps, claimed, "extraction_timeout", error);
    if (error instanceof StorageUnavailableError)
      return failProcessing(deps, claimed, "storage_unavailable", error);
    if (error instanceof AppError && error.code === "analysis_not_found") throw error;
    return failProcessing(deps, claimed, "extraction_failed", error);
  }
}

/**
 * Fait avancer une analyse aussi loin que possible. Idempotent : peut être appelé plusieurs
 * fois (double clic, nouvel essai réseau, rechargement de page) sans créer de doublon ni
 * lancer deux extractions.
 */
export async function confirmUpload(
  deps: AnalysisDeps,
  userId: string,
  analysisId: string,
): Promise<AnalysisView> {
  let row = await deps.store.findOwned(userId, analysisId);
  if (!row) throw new AppError("analysis_not_found");

  let bytes: Uint8Array | null = null;
  let format: DocumentFormat | null = null;

  if (row.status === "pending_upload") {
    ({ row, bytes, format } = await validateUpload(deps, row));
  }
  if (row.status === "uploaded") {
    row = await runExtraction(deps, row, { bytes, format });
  } else if (row.status === "extracting") {
    // Traitement en cours ailleurs. S'il n'a plus donné signe de vie, il est déclaré interrompu.
    const lastActivity = row.processing_heartbeat_at ?? row.processing_started_at;
    const stalled =
      lastActivity !== null &&
      now(deps).getTime() - new Date(lastActivity).getTime() > deps.limits.processingStallTimeoutMs;
    if (stalled) {
      const failed = await deps.store.transition(userId, analysisId, ["extracting"], {
        status: "failed",
        error_code: "processing_timeout",
      });
      row = failed ?? (await reload(deps, row));
    }
  }
  // extracted, analyzing, completed, failed : l'état actuel est renvoyé tel quel.
  return toAnalysisView(row);
}

/** Relance le traitement d'une analyse échouée pour une cause non liée au document. */
export async function retryAnalysis(
  deps: AnalysisDeps,
  userId: string,
  analysisId: string,
): Promise<AnalysisView> {
  const row = await deps.store.findOwned(userId, analysisId);
  if (!row) throw new AppError("analysis_not_found");
  if (row.status !== "failed") return toAnalysisView(row);
  if (!isRetryable(row) || row.attempt_count >= ANALYSIS_MAX_ATTEMPTS)
    throw new AppError("retry_not_allowed");

  const requeued = await deps.store.transition(userId, analysisId, ["failed"], {
    status: "uploaded",
    mime_type: row.mime_type ?? undefined,
    file_size_bytes: row.file_size_bytes ?? undefined,
  });
  if (!requeued) return toAnalysisView(await reload(deps, row));
  logger.info("analysis_retried", { analysisId, attempt: row.attempt_count + 1 });
  return toAnalysisView(await runExtraction(deps, requeued, { bytes: null, format: null }));
}

/**
 * Suppression coordonnée : le fichier d'abord, la ligne ensuite.
 *
 * Si le stockage échoue, la ligne est conservée : l'analyse reste visible et la suppression
 * peut être retentée. On ne laisse jamais un fichier sans analyse pour le retrouver.
 * Les événements d'usage (quota) ne sont pas supprimés.
 */
export async function deleteAnalysis(
  deps: AnalysisDeps,
  userId: string,
  analysisId: string,
): Promise<void> {
  const row = await deps.store.findOwned(userId, analysisId);
  if (!row) throw new AppError("analysis_not_found");

  let removedObjects: number;
  try {
    removedObjects = await deps.storage.removeFolder(folderOf(row.storage_path));
  } catch (error) {
    logger.error("analysis_delete_storage_failed", { analysisId }, error);
    throw new AppError("storage_unavailable", { cause: error });
  }

  const deleted = await deps.store.deleteOwned(userId, analysisId);
  logger.info("analysis_deleted", { analysisId, removedObjects, rowDeleted: deleted });
  if (!deleted) throw new AppError("analysis_not_found");
}
