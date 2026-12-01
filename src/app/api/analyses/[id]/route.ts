import type { NextRequest } from "next/server";
import { getAnalysisDeps } from "@/lib/analyses/deps";
import { deleteAnalysis, getAnalysis } from "@/lib/analyses/service";
import { errorResponse, isUuid, json, withUser } from "@/lib/api/respond";

type Context = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, { params }: Context) {
  return withUser(request, "analyses.get", async (user) => {
    const { id } = await params;
    if (!isUuid(id)) return errorResponse("analysis_not_found");
    return json({ analysis: await getAnalysis(getAnalysisDeps(), user.id, id) });
  });
}

export async function DELETE(request: NextRequest, { params }: Context) {
  return withUser(request, "analyses.delete", async (user) => {
    const { id } = await params;
    if (!isUuid(id)) return errorResponse("analysis_not_found");
    await deleteAnalysis(getAnalysisDeps(), user.id, id);
    return json({ deleted: true });
  });
}
