"use client";

import { Button } from "@/components/ui/button";
import { fr } from "@/lib/i18n/fr";

/**
 * Limite d'erreur globale : n'affiche jamais le détail technique de l'erreur à l'utilisateur.
 * `digest` est un identifiant opaque permettant de retrouver l'erreur dans les journaux serveur.
 */
export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main
      id="contenu"
      className="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center"
    >
      <h1 className="text-2xl font-semibold tracking-tight">{fr.errorPage.title}</h1>
      <p className="max-w-md text-muted-foreground">{fr.errors.unexpected}</p>
      {error.digest ? (
        <p className="font-mono text-xs text-muted-foreground">Réf. {error.digest}</p>
      ) : null}
      <Button variant="secondary" onClick={reset}>
        {fr.errorPage.retry}
      </Button>
    </main>
  );
}
