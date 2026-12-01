import { ANALYSIS_MAX_ATTEMPTS, canTransition, type AnalysisStatus } from "@/lib/analysis/status";
import type { AnalysisStore, CompletionOutcome, TransitionPatch } from "@/lib/analyses/store";
import type { AnalysisRow } from "@/lib/analyses/types";
import type { ExtractedSegment } from "@/lib/documents/extract";
import {
  StorageUnavailableError,
  type DocumentStorage,
  type SignedUpload,
} from "@/lib/documents/storage";

/**
 * Doublures en mémoire pour les tests unitaires du service. Elles reproduisent les règles
 * imposées par la base (transitions, tentatives, unicité, quota) ; les tests d'intégration
 * vérifient les mêmes scénarios contre le vrai projet Supabase.
 */

export class MemoryStore implements AnalysisStore {
  readonly rows = new Map<string, AnalysisRow>();
  readonly pages = new Map<string, ExtractedSegment[]>();
  readonly quotaEvents: { userId: string; analysisId: string }[] = [];
  private clock = Date.now();

  private tick(): string {
    this.clock += 1000;
    return new Date(this.clock).toISOString();
  }

  private owned(userId: string, analysisId: string): AnalysisRow | undefined {
    const row = this.rows.get(analysisId);
    return row && row.user_id === userId ? row : undefined;
  }

  async findOwned(userId: string, analysisId: string) {
    const row = this.owned(userId, analysisId);
    return row ? { ...row } : null;
  }

  async findPendingByFilename(userId: string, originalFilename: string, since: Date) {
    const match = [...this.rows.values()]
      .filter(
        (row) =>
          row.user_id === userId &&
          row.original_filename === originalFilename &&
          row.status === "pending_upload" &&
          new Date(row.created_at) >= since,
      )
      .sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
    return match ? { ...match } : null;
  }

  async countInFlight(userId: string) {
    return [...this.rows.values()].filter(
      (row) =>
        row.user_id === userId && ["pending_upload", "uploaded", "extracting"].includes(row.status),
    ).length;
  }

  async countCreatedSince(userId: string, since: Date) {
    return [...this.rows.values()].filter(
      (row) => row.user_id === userId && new Date(row.created_at) >= since,
    ).length;
  }

  async countQuotaUsed(userId: string) {
    return this.quotaEvents.filter((event) => event.userId === userId).length;
  }

  async insertPending(input: {
    id: string;
    userId: string;
    title: string;
    originalFilename: string;
    storagePath: string;
  }): Promise<AnalysisRow | "duplicate"> {
    // Laisse la main, comme un aller-retour réseau : permet de tester les créations simultanées.
    await Promise.resolve();
    const duplicate = [...this.rows.values()].some(
      (row) =>
        row.user_id === input.userId &&
        row.original_filename === input.originalFilename &&
        row.status === "pending_upload",
    );
    if (duplicate) return "duplicate";
    const timestamp = this.tick();
    const row: AnalysisRow = {
      id: input.id,
      user_id: input.userId,
      title: input.title,
      original_filename: input.originalFilename,
      storage_path: input.storagePath,
      mime_type: null,
      file_size_bytes: null,
      page_count: null,
      locator_type: null,
      extraction_version: null,
      status: "pending_upload",
      error_code: null,
      verdict: null,
      score: null,
      confidence: null,
      attempt_count: 0,
      processing_started_at: null,
      processing_heartbeat_at: null,
      created_at: timestamp,
      updated_at: timestamp,
      failed_at: null,
    };
    this.rows.set(row.id, row);
    return { ...row };
  }

  async transition(
    userId: string,
    analysisId: string,
    from: readonly AnalysisStatus[],
    patch: TransitionPatch,
  ): Promise<AnalysisRow | null> {
    await Promise.resolve();
    const row = this.owned(userId, analysisId);
    if (!row || !from.includes(row.status)) return null;
    if (!canTransition(row.status, patch.status)) {
      throw new Error(`transition interdite ${row.status} -> ${patch.status}`);
    }
    if (patch.status === "failed" && !patch.error_code) throw new Error("code d'erreur requis");
    if (
      patch.status === "uploaded" &&
      row.status === "failed" &&
      row.attempt_count >= ANALYSIS_MAX_ATTEMPTS
    ) {
      throw new Error("nombre maximal de tentatives atteint");
    }
    const timestamp = this.tick();
    row.updated_at = timestamp;
    if (patch.mime_type !== undefined) row.mime_type = patch.mime_type;
    if (patch.file_size_bytes !== undefined) row.file_size_bytes = patch.file_size_bytes;
    if (patch.status === "extracting") {
      row.attempt_count += 1;
      row.processing_started_at = timestamp;
      row.processing_heartbeat_at = timestamp;
    }
    if (patch.status === "uploaded") {
      row.error_code = null;
      row.failed_at = null;
      row.processing_started_at = null;
      row.processing_heartbeat_at = null;
    }
    if (patch.status === "failed") {
      row.error_code = patch.error_code ?? null;
      row.failed_at = timestamp;
    }
    row.status = patch.status;
    return { ...row };
  }

  async completeExtraction(input: {
    userId: string;
    analysisId: string;
    segments: readonly ExtractedSegment[];
    locatorType: "page" | "section";
    extractionVersion: string;
    quotaLimit: number;
  }): Promise<CompletionOutcome> {
    await Promise.resolve();
    const row = this.owned(input.userId, input.analysisId);
    if (!row) return "not_found";
    if (row.status === "extracted") return "already_extracted";
    if (row.status !== "extracting") return "state_conflict";
    // Vérification et consommation sans point de suspension entre les deux : même atomicité
    // que la fonction SQL complete_extraction (verrou par compte).
    const alreadyCounted = this.quotaEvents.some((event) => event.analysisId === row.id);
    if (!alreadyCounted) {
      const used = this.quotaEvents.filter((event) => event.userId === input.userId).length;
      if (used >= input.quotaLimit) return "quota_exceeded";
      this.quotaEvents.push({ userId: input.userId, analysisId: row.id });
    }
    this.pages.set(row.id, [...input.segments]);
    row.status = "extracted";
    row.page_count = input.segments.length;
    row.locator_type = input.locatorType;
    row.extraction_version = input.extractionVersion;
    row.processing_heartbeat_at = null;
    row.updated_at = this.tick();
    return "extracted";
  }

  async deleteOwned(userId: string, analysisId: string) {
    if (!this.owned(userId, analysisId)) return false;
    this.rows.delete(analysisId);
    this.pages.delete(analysisId);
    return true;
  }

  /** Antidate le dernier signe d'activité d'un traitement (simule un traitement bloqué). */
  backdateActivity(analysisId: string, date: Date) {
    const row = this.rows.get(analysisId);
    if (row) row.processing_heartbeat_at = row.processing_started_at = date.toISOString();
  }
}

type Operation = "sign" | "stat" | "download" | "remove";

export class MemoryStorage implements DocumentStorage {
  readonly objects = new Map<string, Uint8Array>();
  readonly signedPaths: string[] = [];
  readonly calls: Record<Operation, number> = { sign: 0, stat: 0, download: 0, remove: 0 };
  private readonly failures = new Map<Operation, number>();

  /** Fait échouer les `times` prochains appels de l'opération (panne de stockage simulée). */
  failNext(operation: Operation, times = 1) {
    this.failures.set(operation, times);
  }

  private guard(operation: Operation) {
    this.calls[operation]++;
    const remaining = this.failures.get(operation) ?? 0;
    if (remaining > 0) {
      this.failures.set(operation, remaining - 1);
      throw new StorageUnavailableError(operation);
    }
  }

  /** Ce que ferait le navigateur avec l'URL signée : dépose le fichier au chemin autorisé. */
  put(path: string, bytes: Uint8Array) {
    this.objects.set(path, bytes);
  }

  async createSignedUpload(path: string): Promise<SignedUpload> {
    this.guard("sign");
    this.signedPaths.push(path);
    return { signedUrl: `https://stockage.invalid/upload/${path}?token=jeton-de-test` };
  }

  async stat(path: string) {
    this.guard("stat");
    const object = this.objects.get(path);
    return object ? { sizeBytes: object.length } : null;
  }

  async download(path: string) {
    this.guard("download");
    const object = this.objects.get(path);
    if (!object) throw new StorageUnavailableError("download");
    return Uint8Array.from(object);
  }

  async removeFolder(folder: string) {
    this.guard("remove");
    const paths = [...this.objects.keys()].filter((path) => path.startsWith(`${folder}/`));
    for (const path of paths) this.objects.delete(path);
    return paths.length;
  }
}
