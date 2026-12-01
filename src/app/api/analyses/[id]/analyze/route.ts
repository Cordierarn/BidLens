import { after, type NextRequest } from "next/server";
import { aiConfigurationIssues, getJobQueue, getWorkerDeps } from "@/lib/ai/deps";
import { triggerWorker } from "@/lib/ai/trigger";
import { runWorker } from "@/lib/ai/worker";
import { getAnalysisDeps } from "@/lib/analyses/deps";
import { launchAnalysis, loadCompanyCriteria } from "@/lib/analyses/launch";
import { errorResponse, isUuid, json, withUser } from "@/lib/api/respond";
import { logger } from "@/lib/logger";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

// Le traitement démarré après la réponse dispose de cette durée ; au-delà, il est repris par
// le déclencheur périodique.
export const maxDuration = 300;

type Context = { params: Promise<{ id: string }> };

/**
 * Lance l'analyse IA. La réponse est immédiate : le traitement continue côté serveur, que le
 * navigateur reste ouvert ou non.
 */
export async function POST(request: NextRequest, { params }: Context) {
  return withUser(request, "analyses.analyze", async (user) => {
    const { id } = await params;
    if (!isUuid(id)) return errorResponse("analysis_not_found");

    // Sans configuration complète (clé et modèle), aucune analyse n'est mise en file.
    const issues = aiConfigurationIssues();
    if (issues.length > 0) {
      logger.error("ai_not_configured", {
        variables: issues.map((issue) => issue.variable).join(","),
      });
      return errorResponse("ai_not_configured");
    }

    const admin = createSupabaseAdminClient();
    const result = await launchAnalysis(
      {
        store: getAnalysisDeps().store,
        queue: getJobQueue(),
        criteria: (userId) => loadCompanyCriteria(admin, userId),
      },
      user.id,
      id,
    );

    after(async () => {
      try {
        const report = await runWorker(getWorkerDeps(), { jobId: result.jobId });
        if (report.moreWork) await triggerWorker();
      } catch (error) {
        // Le job reste en file : le déclencheur périodique le reprendra.
        logger.error("worker_start_failed", { jobId: result.jobId }, error);
      }
    });

    return json(
      { analysis: result.analysis, job: { id: result.jobId } },
      result.started ? 202 : 200,
    );
  });
}
