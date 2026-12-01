import { describe, expect, it } from "vitest";
import {
  ANALYSIS_MAX_ATTEMPTS,
  ANALYSIS_STATUSES,
  ANALYSIS_TRANSITIONS,
  canRetry,
  canTransition,
  detectStall,
  isAnalysisStatus,
  isProcessing,
  isSettled,
} from "@/lib/analysis/status";
import { fr } from "@/lib/i18n/fr";

const MINUTE = 60_000;
const timeouts = { processingMs: 15 * MINUTE, pendingUploadMs: 120 * MINUTE };
const now = new Date("2027-02-03T10:00:00Z");
const minutesAgo = (minutes: number) => new Date(now.getTime() - minutes * MINUTE);

describe("transitions", () => {
  it("couvre tous les statuts et ne cible que des statuts connus", () => {
    expect(Object.keys(ANALYSIS_TRANSITIONS).sort()).toEqual([...ANALYSIS_STATUSES].sort());
    for (const targets of Object.values(ANALYSIS_TRANSITIONS)) {
      for (const target of targets) expect(isAnalysisStatus(target)).toBe(true);
    }
  });

  it("autorise le parcours nominal", () => {
    expect(canTransition("pending_upload", "uploaded")).toBe(true);
    expect(canTransition("uploaded", "extracting")).toBe(true);
    expect(canTransition("extracting", "extracted")).toBe(true);
    expect(canTransition("extracted", "analyzing")).toBe(true);
    expect(canTransition("analyzing", "completed")).toBe(true);
  });

  it("interdit les raccourcis et les retours arrière", () => {
    expect(canTransition("pending_upload", "extracting")).toBe(false);
    expect(canTransition("uploaded", "analyzing")).toBe(false);
    expect(canTransition("extracting", "analyzing")).toBe(false);
    expect(canTransition("uploaded", "completed")).toBe(false);
    expect(canTransition("analyzing", "extracting")).toBe(false);
    expect(canTransition("completed", "failed")).toBe(false);
    expect(canTransition("completed", "uploaded")).toBe(false);
    expect(canTransition("failed", "extracting")).toBe(false);
    expect(canTransition("failed", "analyzing")).toBe(false);
    // Relance de l'analyse IA sans réextraction.
    expect(canTransition("failed", "extracted")).toBe(true);
  });

  it("aucun statut ne peut transiter vers lui-même", () => {
    for (const status of ANALYSIS_STATUSES) expect(canTransition(status, status)).toBe(false);
  });

  it("tout statut non terminal peut échouer", () => {
    for (const status of [
      "pending_upload",
      "uploaded",
      "extracting",
      "extracted",
      "analyzing",
    ] as const) {
      expect(canTransition(status, "failed")).toBe(true);
    }
  });

  it("classe les statuts en cours et stabilisés", () => {
    expect(ANALYSIS_STATUSES.filter(isProcessing)).toEqual(["extracting", "analyzing"]);
    expect(ANALYSIS_STATUSES.filter(isSettled)).toEqual(["completed", "failed"]);
  });

  it("chaque statut, verdict et niveau de confiance a un libellé français", () => {
    expect(Object.keys(fr.analysisStatus).sort()).toEqual([...ANALYSIS_STATUSES].sort());
    expect(Object.keys(fr.verdict)).toEqual(["GO", "NO_GO", "CLARIFY"]);
    expect(Object.keys(fr.confidence)).toEqual(["low", "medium", "high"]);
  });
});

describe("relance", () => {
  it("autorise la relance d'un échec avec fichier validé et tentatives restantes", () => {
    expect(canRetry({ status: "failed", attemptCount: 1, hasValidatedFile: true })).toBe(true);
  });

  it("refuse la relance sans fichier validé, au-delà du maximum ou hors échec", () => {
    expect(canRetry({ status: "failed", attemptCount: 0, hasValidatedFile: false })).toBe(false);
    expect(
      canRetry({ status: "failed", attemptCount: ANALYSIS_MAX_ATTEMPTS, hasValidatedFile: true }),
    ).toBe(false);
    expect(canRetry({ status: "completed", attemptCount: 1, hasValidatedFile: true })).toBe(false);
    expect(canRetry({ status: "analyzing", attemptCount: 1, hasValidatedFile: true })).toBe(false);
  });
});

describe("détection d'un traitement bloqué", () => {
  const base = {
    createdAt: minutesAgo(300),
    processingStartedAt: null,
    processingHeartbeatAt: null,
  };

  it("signale un traitement sans activité au-delà du délai", () => {
    expect(
      detectStall(
        {
          ...base,
          status: "analyzing",
          processingStartedAt: minutesAgo(40),
          processingHeartbeatAt: minutesAgo(16),
        },
        now,
        timeouts,
      ),
    ).toBe("processing_timeout");
  });

  it("se fie au dernier signe d'activité, pas à l'heure de début", () => {
    expect(
      detectStall(
        {
          ...base,
          status: "analyzing",
          processingStartedAt: minutesAgo(40),
          processingHeartbeatAt: minutesAgo(2),
        },
        now,
        timeouts,
      ),
    ).toBeNull();
  });

  it("retombe sur l'heure de début en l'absence de signe d'activité", () => {
    expect(
      detectStall(
        { ...base, status: "extracting", processingStartedAt: minutesAgo(20) },
        now,
        timeouts,
      ),
    ).toBe("processing_timeout");
    expect(
      detectStall(
        { ...base, status: "extracting", processingStartedAt: minutesAgo(5) },
        now,
        timeouts,
      ),
    ).toBeNull();
  });

  it("expire un envoi jamais finalisé", () => {
    expect(
      detectStall({ ...base, status: "pending_upload", createdAt: minutesAgo(121) }, now, timeouts),
    ).toBe("upload_expired");
    expect(
      detectStall({ ...base, status: "pending_upload", createdAt: minutesAgo(30) }, now, timeouts),
    ).toBeNull();
  });

  it("ne signale jamais une analyse en attente de traitement, terminée ou échouée", () => {
    for (const status of ["uploaded", "extracted", "completed", "failed"] as const) {
      expect(
        detectStall(
          {
            status,
            createdAt: minutesAgo(9999),
            processingStartedAt: minutesAgo(9999),
            processingHeartbeatAt: null,
          },
          now,
          timeouts,
        ),
      ).toBeNull();
    }
  });

  it("les codes renvoyés existent dans le catalogue d'erreurs", () => {
    expect(fr.errors).toHaveProperty("processing_timeout");
    expect(fr.errors).toHaveProperty("upload_expired");
  });
});
