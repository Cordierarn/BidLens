import type { Metadata } from "next";
import Link from "next/link";
import { FolderOpen } from "lucide-react";
import { StatusBadge } from "@/components/analyses/status-badge";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { buttonClasses } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ANALYSIS_COLUMNS, toAnalysisView, type AnalysisRow } from "@/lib/analyses/types";
import { requireUser } from "@/lib/auth/session";
import { formatDateTimeFr, toUtcIso } from "@/lib/format/date";
import { fr } from "@/lib/i18n/fr";
import { analysisPath, routes } from "@/lib/routes";
import { createSupabaseServerClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: fr.dashboard.title };

type SearchParams = Promise<{ notice?: string | string[] }>;

/**
 * Tableau de bord minimal : liste des documents de l'utilisateur, lue avec sa session (RLS),
 * avec le verdict et le score des analyses terminées.
 */
export default async function DashboardPage({ searchParams }: { searchParams: SearchParams }) {
  const user = await requireUser();
  const { notice } = await searchParams;

  const supabase = await createSupabaseServerClient();
  const { data } = await supabase
    .from("analyses")
    .select(ANALYSIS_COLUMNS)
    .order("created_at", { ascending: false })
    .limit(50);
  const analyses = ((data ?? []) as unknown as AnalysisRow[]).map(toAnalysisView);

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
        <Link href={routes.newAnalysis} className={buttonClasses()}>
          {fr.dashboard.newAnalysis}
        </Link>
      </div>

      {analyses.length === 0 ? (
        <Card className="flex flex-col items-center gap-3 py-14 text-center">
          <FolderOpen aria-hidden="true" className="size-10 text-muted-foreground" />
          <h2 className="text-lg font-semibold">{fr.dashboard.emptyTitle}</h2>
          <p className="max-w-md text-sm leading-6 text-muted-foreground">
            {fr.dashboard.emptyBody}
          </p>
        </Card>
      ) : (
        <section aria-labelledby="documents">
          <h2 id="documents" className="sr-only">
            {fr.analyses.listTitle}
          </h2>
          <ul className="flex flex-col gap-3">
            {analyses.map((analysis) => (
              <li key={analysis.id}>
                <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
                  <div className="min-w-0">
                    <Link
                      href={analysisPath(analysis.id)}
                      className="block truncate font-medium hover:underline"
                    >
                      {analysis.title}
                    </Link>
                    <p className="mt-1 text-sm text-muted-foreground">
                      <time dateTime={toUtcIso(analysis.createdAt) ?? undefined}>
                        {formatDateTimeFr(analysis.createdAt)}
                      </time>
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-3">
                    {analysis.status === "completed" && analysis.verdict ? (
                      <Badge
                        data-verdict={analysis.verdict}
                        tone={
                          analysis.verdict === "GO"
                            ? "success"
                            : analysis.verdict === "NO_GO"
                              ? "danger"
                              : "warning"
                        }
                      >
                        {fr.verdict[analysis.verdict]}
                        {analysis.score !== null ? ` · ${analysis.score}/100` : ""}
                      </Badge>
                    ) : (
                      <StatusBadge status={analysis.status} />
                    )}
                    <Link
                      href={analysisPath(analysis.id)}
                      className={buttonClasses({ variant: "secondary", size: "sm" })}
                    >
                      {fr.analyses.open}
                    </Link>
                  </div>
                </Card>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
