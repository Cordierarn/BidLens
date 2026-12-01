import type { NextRequest } from "next/server";
import { getAnalysisDeps } from "@/lib/analyses/deps";
import { getLatestJob } from "@/lib/analyses/launch";
import { deleteAnalysis, getAnalysis } from "@/lib/analyses/service";
import { errorResponse, isUuid, json, withUser } from "@/lib/api/respond";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

type Context = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, { params }: Context) {
  return withUser(request, "analyses.get", async (user) => {
    const { id } = await params;
    if (!isUuid(id)) return errorResponse("analysis_not_found");
    const analysis = await getAnalysis(getAnalysisDeps(), user.id, id);
    // Avancement de l'analyse IA, lu en base : il reflète l'état réel même après fermeture de la page.
    const job = await getLatestJob(createSupabaseAdminClient(), user.id, id);
    return json({ analysis, job });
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
