import "server-only";
import { ANALYSIS_MAX_ATTEMPTS } from "@/lib/analysis/status";
import { requireLimitsEnv } from "@/lib/env/server";

/**
 * Limites applicatives centralisées. Les valeurs surchargées par l'environnement sont validées ;
 * les autres sont des constantes alignées sur les contraintes SQL.
 */
export function getLimits() {
  const env = requireLimitsEnv();
  return {
    /** Taille maximale d'un document (20 Mo par défaut, MAX_UPLOAD_SIZE_MB). */
    maxUploadBytes: env.maxUploadSizeMb * 1024 * 1024,
    /** Nombre d'analyses gratuites par compte (3 par défaut, FREE_ANALYSIS_LIMIT). */
    freeAnalysesPerAccount: env.freeAnalysisLimit,
    /** Tentatives de traitement par analyse (identique à analysis_max_attempts() en SQL). */
    maxProcessingAttempts: ANALYSIS_MAX_ATTEMPTS,
    /** Sans activité au-delà de ce délai, un traitement est considéré bloqué. */
    processingStallTimeoutMs: 15 * 60 * 1000,
    /** Délai pour recevoir un fichier valide après création de l'analyse. */
    pendingUploadTimeoutMs: 2 * 60 * 60 * 1000,
    /** Analyses simultanément en attente d'envoi ou en cours de traitement, par compte. */
    maxInFlightAnalyses: 3,
    /** Créations d'analyses par heure et par compte (protection contre les envois abusifs). */
    maxCreationsPerHour: 20,
  } as const;
}

export const ACCEPTED_MIME_TYPES = [
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
] as const;

export const DOCUMENTS_BUCKET = "documents";
