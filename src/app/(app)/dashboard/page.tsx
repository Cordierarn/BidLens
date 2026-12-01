import type { Metadata } from "next";
import { FolderOpen } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { requireUser } from "@/lib/auth/session";
import { fr } from "@/lib/i18n/fr";

export const metadata: Metadata = { title: fr.dashboard.title };

type SearchParams = Promise<{ notice?: string | string[] }>;

/**
 * Tableau de bord provisoire (Phase 1) : prouve l'accès authentifié à l'espace privé.
 * La liste des analyses et le bouton « Nouvelle analyse » arrivent en Phases 2 et 4.
 */
export default async function DashboardPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireUser();
  const { notice } = await searchParams;

  return (
    <div className="flex flex-col gap-6">
      {notice === "password_updated" ? (
        <Alert tone="success">{fr.auth.passwordUpdated}</Alert>
      ) : null}

      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight">{fr.dashboard.title}</h1>
          <p className="mt-1 truncate text-sm text-muted-foreground">
            {fr.dashboard.signedInAs} {user.email}
          </p>
        </div>
        <Button disabled title={fr.dashboard.newAnalysisSoon}>
          {fr.dashboard.newAnalysis}
        </Button>
      </div>

      <Card className="flex flex-col items-center gap-3 py-14 text-center">
        <FolderOpen aria-hidden="true" className="size-10 text-muted-foreground" />
        <h2 className="text-lg font-semibold">{fr.dashboard.emptyTitle}</h2>
        <p className="max-w-md text-sm leading-6 text-muted-foreground">{fr.dashboard.emptyBody}</p>
      </Card>
    </div>
  );
}
