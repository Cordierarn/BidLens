import { fr } from "@/lib/i18n/fr";
import { cn } from "@/lib/utils";

/** Avertissement Responsible AI, affiché sur toutes les pages de l'application. */
export function AiDisclaimer({ className }: { className?: string }) {
  return (
    <p className={cn("text-xs leading-5 text-muted-foreground", className)}>
      <span className="font-semibold">{fr.disclaimer.title}. </span>
      {fr.disclaimer.body}
    </p>
  );
}
