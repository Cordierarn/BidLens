import type { Metadata } from "next";
import { CriteriaForm } from "@/components/criteria/criteria-form";
import { Card } from "@/components/ui/card";
import { loadCompanyCriteria } from "@/lib/analyses/launch";
import { requireUser } from "@/lib/auth/session";
import { fr } from "@/lib/i18n/fr";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: fr.criteria.title };

export default async function CriteriaPage() {
  const user = await requireUser();
  // Lecture avec la session de l'utilisateur : la RLS ne renvoie que sa propre ligne.
  const criteria = await loadCompanyCriteria(await createSupabaseServerClient(), user.id);

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{fr.criteria.title}</h1>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">{fr.criteria.intro}</p>
      </div>
      <Card>
        <CriteriaForm criteria={criteria} />
      </Card>
    </div>
  );
}
