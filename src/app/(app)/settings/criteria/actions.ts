"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth/session";
import { fieldErrorsFrom, type FieldErrors } from "@/lib/auth/schemas";
import { criteriaSchema } from "@/lib/criteria/schema";
import { userMessage } from "@/lib/errors/app-error";
import { fr } from "@/lib/i18n/fr";
import { logger } from "@/lib/logger";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export type CriteriaFormState = {
  status: "idle" | "error" | "success";
  message?: string;
  fieldErrors?: FieldErrors;
  /**
   * Saisie renvoyée telle quelle après une erreur : React réinitialise le formulaire à la fin
   * de l'action, et l'utilisateur ne doit pas perdre ce qu'il a tapé.
   */
  values?: Record<string, string>;
};

const FIELDS = [
  "expertise",
  "certifications",
  "technologies",
  "excluded_sectors",
  "geographic_scope",
  "minimum_budget",
  "maximum_budget",
  "capacity_notes",
  "minimum_lead_time_days",
] as const;

function submittedValues(formData: FormData): Record<string, string> {
  const values: Record<string, string> = {};
  for (const field of FIELDS) {
    const value = formData.get(field);
    values[field] = typeof value === "string" ? value.slice(0, 20_000) : "";
  }
  return values;
}

/**
 * Enregistre les critères de l'utilisateur avec SA session : la RLS garantit qu'il ne peut
 * écrire que sa propre ligne.
 */
export async function saveCriteriaAction(
  _previous: CriteriaFormState,
  formData: FormData,
): Promise<CriteriaFormState> {
  const user = await requireUser();
  const values = submittedValues(formData);
  const parsed = criteriaSchema.safeParse(values);
  if (!parsed.success) {
    return {
      status: "error",
      message: userMessage("validation_failed"),
      fieldErrors: fieldErrorsFrom(parsed.error),
      values,
    };
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase
    .from("company_criteria")
    .upsert(
      { user_id: user.id, ...parsed.data, budget_currency: "EUR" },
      { onConflict: "user_id" },
    );
  if (error) {
    logger.error("criteria_save_failed", { userId: user.id }, error);
    return { status: "error", message: userMessage("unexpected"), values };
  }
  revalidatePath("/settings/criteria");
  return { status: "success", message: fr.criteria.saved };
}
