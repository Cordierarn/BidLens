import type { EnvIssue } from "@/lib/env/parse";
import { Alert } from "@/components/ui/alert";
import { Card, CardDescription, CardTitle } from "@/components/ui/card";
import { fr } from "@/lib/i18n/fr";

/**
 * Écran affiché quand la configuration obligatoire est absente ou invalide.
 * En développement : liste des variables concernées (noms et nature du problème, jamais de
 * valeur). En production : message générique.
 */
export function ConfigError({
  issues,
  showDetails,
}: {
  issues: readonly EnvIssue[];
  showDetails: boolean;
}) {
  if (!showDetails) {
    return (
      <Card className="mx-auto w-full max-w-lg">
        <CardTitle>{fr.config.title}</CardTitle>
        <CardDescription className="mt-2">{fr.config.prodBody}</CardDescription>
      </Card>
    );
  }

  return (
    <Card className="mx-auto w-full max-w-2xl">
      <CardTitle>{fr.config.title}</CardTitle>
      <CardDescription className="mt-2">{fr.config.devIntro}</CardDescription>
      <ul className="mt-4 flex flex-col gap-2">
        {issues.map((issue) => (
          <li
            key={`${issue.variable}-${issue.problem}`}
            className="rounded-control border border-border bg-surface-muted px-3 py-2 text-sm"
          >
            <code className="font-mono font-semibold">{issue.variable}</code>
            <span className="text-muted-foreground">
              {" — "}
              {issue.problem === "missing" ? fr.config.missing : fr.config.invalid}
              {issue.problem === "invalid" ? ` : ${issue.detail}` : ""}
            </span>
          </li>
        ))}
      </ul>
      <Alert tone="info" className="mt-4">
        {fr.config.devHelp}
      </Alert>
    </Card>
  );
}
