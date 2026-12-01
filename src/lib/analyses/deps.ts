import "server-only";
import { DOCUMENTS_BUCKET, getLimits } from "@/lib/config/limits";
import { SupabaseDocumentStorage } from "@/lib/documents/storage";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import type { AnalysisDeps } from "./service";
import { SupabaseAnalysisStore } from "./store";

/** Dépendances réelles du service d'analyse : base et stockage Supabase, limites configurées. */
export function getAnalysisDeps(): AnalysisDeps {
  const admin = createSupabaseAdminClient();
  return {
    store: new SupabaseAnalysisStore(admin),
    storage: new SupabaseDocumentStorage(admin, DOCUMENTS_BUCKET),
    limits: getLimits(),
  };
}
