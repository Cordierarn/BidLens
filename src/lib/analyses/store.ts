import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AnalysisStatus } from "@/lib/analysis/status";
import type { ExtractedSegment } from "@/lib/documents/extract";
import { ANALYSIS_COLUMNS, type AnalysisRow } from "./types";

export type CompletionOutcome =
  "extracted" | "already_extracted" | "quota_exceeded" | "state_conflict" | "not_found";

export type TransitionPatch = {
  status: AnalysisStatus;
  mime_type?: string;
  file_size_bytes?: number;
  error_code?: string;
};

/**
 * Accès aux données des analyses pour le serveur. Chaque méthode qui vise une analyse prend
 * l'identifiant du propriétaire : une analyse d'un autre compte est indiscernable d'une
 * analyse inexistante.
 */
export interface AnalysisStore {
  findOwned(userId: string, analysisId: string): Promise<AnalysisRow | null>;
  findPendingByFilename(
    userId: string,
    originalFilename: string,
    since: Date,
  ): Promise<AnalysisRow | null>;
  countInFlight(userId: string): Promise<number>;
  countCreatedSince(userId: string, since: Date): Promise<number>;
  countQuotaUsed(userId: string): Promise<number>;
  /** Insère une analyse en `pending_upload`. `duplicate` : une analyse identique existe déjà. */
  insertPending(row: {
    id: string;
    userId: string;
    title: string;
    originalFilename: string;
    storagePath: string;
  }): Promise<AnalysisRow | "duplicate">;
  /**
   * Transition conditionnelle : n'est appliquée que si le statut actuel est l'un de `from`.
   * Renvoie `null` si aucune ligne ne correspond (un autre exécutant est passé avant).
   */
  transition(
    userId: string,
    analysisId: string,
    from: readonly AnalysisStatus[],
    patch: TransitionPatch,
  ): Promise<AnalysisRow | null>;
  completeExtraction(input: {
    userId: string;
    analysisId: string;
    segments: readonly ExtractedSegment[];
    locatorType: "page" | "section";
    extractionVersion: string;
    quotaLimit: number;
  }): Promise<CompletionOutcome>;
  deleteOwned(userId: string, analysisId: string): Promise<boolean>;
}

export class StoreError extends Error {
  constructor(operation: string, options?: { cause?: unknown }) {
    super(`store_error:${operation}`, options);
    this.name = "StoreError";
  }
}

const IN_FLIGHT: AnalysisStatus[] = ["pending_upload", "uploaded", "extracting"];
const UNIQUE_VIOLATION = "23505";

export class SupabaseAnalysisStore implements AnalysisStore {
  /** @param client client administrateur (clé secrète) : la propriété est vérifiée ici. */
  constructor(private readonly client: SupabaseClient) {}

  private get analyses() {
    return this.client.from("analyses");
  }

  async findOwned(userId: string, analysisId: string): Promise<AnalysisRow | null> {
    const { data, error } = await this.analyses
      .select(ANALYSIS_COLUMNS)
      .eq("id", analysisId)
      .eq("user_id", userId)
      .maybeSingle();
    if (error) throw new StoreError("findOwned", { cause: error });
    return data as AnalysisRow | null;
  }

  async findPendingByFilename(userId: string, originalFilename: string, since: Date) {
    const { data, error } = await this.analyses
      .select(ANALYSIS_COLUMNS)
      .eq("user_id", userId)
      .eq("original_filename", originalFilename)
      .eq("status", "pending_upload")
      .gte("created_at", since.toISOString())
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) throw new StoreError("findPendingByFilename", { cause: error });
    return data as AnalysisRow | null;
  }

  private async count(
    result: PromiseLike<{ count: number | null; error: unknown }>,
    label: string,
  ) {
    const { count, error } = await result;
    if (error || count === null) throw new StoreError(`count:${label}`, { cause: error });
    return count;
  }

  private head(table: "analyses" | "usage_events") {
    return this.client.from(table).select("id", { count: "exact", head: true });
  }

  countInFlight(userId: string) {
    return this.count(
      this.head("analyses").eq("user_id", userId).in("status", IN_FLIGHT),
      "inFlight",
    );
  }

  countCreatedSince(userId: string, since: Date) {
    return this.count(
      this.head("analyses").eq("user_id", userId).gte("created_at", since.toISOString()),
      "createdSince",
    );
  }

  countQuotaUsed(userId: string) {
    return this.count(
      this.head("usage_events").eq("user_id", userId).eq("event_type", "analysis_created"),
      "quotaUsed",
    );
  }

  async insertPending(row: {
    id: string;
    userId: string;
    title: string;
    originalFilename: string;
    storagePath: string;
  }): Promise<AnalysisRow | "duplicate"> {
    const { data, error } = await this.analyses
      .insert({
        id: row.id,
        user_id: row.userId,
        title: row.title,
        original_filename: row.originalFilename,
        storage_path: row.storagePath,
      })
      .select(ANALYSIS_COLUMNS)
      .single();
    if (error?.code === UNIQUE_VIOLATION) return "duplicate";
    if (error || !data) throw new StoreError("insertPending", { cause: error });
    return data as unknown as AnalysisRow;
  }

  async transition(
    userId: string,
    analysisId: string,
    from: readonly AnalysisStatus[],
    patch: TransitionPatch,
  ): Promise<AnalysisRow | null> {
    const { data, error } = await this.analyses
      .update(patch)
      .eq("id", analysisId)
      .eq("user_id", userId)
      .in("status", [...from])
      .select(ANALYSIS_COLUMNS)
      .maybeSingle();
    if (error) throw new StoreError(`transition:${patch.status}`, { cause: error });
    return data as AnalysisRow | null;
  }

  async completeExtraction(input: {
    userId: string;
    analysisId: string;
    segments: readonly ExtractedSegment[];
    locatorType: "page" | "section";
    extractionVersion: string;
    quotaLimit: number;
  }): Promise<CompletionOutcome> {
    const { data, error } = await this.client.rpc("complete_extraction", {
      p_analysis_id: input.analysisId,
      p_user_id: input.userId,
      p_pages: input.segments.map((segment) => ({
        page_number: segment.number,
        extracted_text: segment.text,
        extraction_quality: segment.quality,
      })),
      p_locator_type: input.locatorType,
      p_extraction_version: input.extractionVersion,
      p_quota_limit: input.quotaLimit,
    });
    if (error || typeof data !== "string")
      throw new StoreError("completeExtraction", { cause: error });
    return data as CompletionOutcome;
  }

  async deleteOwned(userId: string, analysisId: string): Promise<boolean> {
    const { data, error } = await this.analyses
      .delete()
      .eq("id", analysisId)
      .eq("user_id", userId)
      .select("id");
    if (error) throw new StoreError("deleteOwned", { cause: error });
    return (data?.length ?? 0) > 0;
  }
}
