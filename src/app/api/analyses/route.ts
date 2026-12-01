import type { NextRequest } from "next/server";
import { z } from "zod";
import { getAnalysisDeps } from "@/lib/analyses/deps";
import { createAnalysis } from "@/lib/analyses/service";
import { errorResponse, json, withUser } from "@/lib/api/respond";

const bodySchema = z.object({
  filename: z.string().min(1).max(1024),
  sizeBytes: z.number().int().nonnegative(),
});

/**
 * Crée une analyse et renvoie l'autorisation d'envoi du fichier.
 * Le corps ne contient que le nom et la taille annoncés : le fichier ne transite pas ici.
 */
export async function POST(request: NextRequest) {
  return withUser(request, "analyses.create", async (user) => {
    const parsed = bodySchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return errorResponse("invalid_request");
    const result = await createAnalysis(getAnalysisDeps(), user.id, parsed.data);
    return json(result, result.upload ? 201 : 200);
  });
}
