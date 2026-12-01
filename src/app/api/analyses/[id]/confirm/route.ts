import type { NextRequest } from "next/server";
import { getAnalysisDeps } from "@/lib/analyses/deps";
import { confirmUpload } from "@/lib/analyses/service";
import { errorResponse, isUuid, json, withUser } from "@/lib/api/respond";

// Validation et extraction s'exécutent dans cette requête (Phase 2).
export const maxDuration = 120;

type Context = { params: Promise<{ id: string }> };

/** Confirme la réception du fichier : validation, puis extraction. Idempotent. */
export async function POST(request: NextRequest, { params }: Context) {
  return withUser(request, "analyses.confirm", async (user) => {
    const { id } = await params;
    if (!isUuid(id)) return errorResponse("analysis_not_found");
    return json({ analysis: await confirmUpload(getAnalysisDeps(), user.id, id) });
  });
}
