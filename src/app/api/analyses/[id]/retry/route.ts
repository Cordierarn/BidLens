import type { NextRequest } from "next/server";
import { getAnalysisDeps } from "@/lib/analyses/deps";
import { retryAnalysis } from "@/lib/analyses/service";
import { errorResponse, isUuid, json, withUser } from "@/lib/api/respond";

export const maxDuration = 120;

type Context = { params: Promise<{ id: string }> };

/** Relance le traitement d'une analyse échouée pour une cause passagère. */
export async function POST(request: NextRequest, { params }: Context) {
  return withUser(request, "analyses.retry", async (user) => {
    const { id } = await params;
    if (!isUuid(id)) return errorResponse("analysis_not_found");
    return json({ analysis: await retryAnalysis(getAnalysisDeps(), user.id, id) });
  });
}
