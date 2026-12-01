import type { AnalysisMetrics } from "@/lib/ai/pipeline";
import { fr } from "@/lib/i18n/fr";

const t = fr.report;

/**
 * Détails techniques et coût estimé : outil interne, rendu uniquement hors production
 * (la page ne charge même pas ces données en production).
 */
export function TechnicalDetails({
  metrics,
  versions,
}: {
  metrics: AnalysisMetrics | null;
  versions: { model: string; schema: string; prompt: string; scoring: string };
}) {
  const rows: [string, string][] = [
    ["Modèle", versions.model],
    ["Schéma / prompts / scoring", `${versions.schema} / ${versions.prompt} / ${versions.scoring}`],
  ];
  if (metrics) {
    const cost =
      metrics.estimated_cost_usd === null
        ? `non calculable (${metrics.cost_unknown_reason ?? "tarif inconnu"})`
        : `${metrics.estimated_cost_usd.toFixed(4)} USD (grille ${metrics.pricing_version})`;
    rows.push(
      [
        "Stratégie",
        `${metrics.strategy} — ${metrics.batches} lot(s), ${metrics.segments} segment(s)`,
      ],
      [
        "Appels au modèle",
        `${metrics.api_calls} (dont ${metrics.failed_attempts.api_calls} en échec, ${metrics.retries} reprise(s))`,
      ],
      ["Tokens d'entrée / sortie", `${metrics.usage.inputTokens} / ${metrics.usage.outputTokens}`],
      [
        "Tokens de cache (lecture / écriture)",
        `${metrics.usage.cacheReadInputTokens} / ${metrics.usage.cacheCreationInputTokens}`,
      ],
      ["Coût estimé", metrics.simulated ? "aucun (client simulé)" : cost],
      ["Durée cumulée des étapes", `${(metrics.duration_ms.total / 1000).toFixed(1)} s`],
      [
        "Durée totale (lancement → fin)",
        metrics.duration_ms.wall_clock === null
          ? "—"
          : `${(metrics.duration_ms.wall_clock / 1000).toFixed(1)} s`,
      ],
      [
        "Durée par étape",
        Object.entries(metrics.duration_ms.by_step)
          .map(([step, ms]) => `${step} ${(ms / 1000).toFixed(1)} s`)
          .join(" · "),
      ],
    );
  }
  return (
    <details
      className="no-print rounded-card border border-dashed border-border-strong p-4 text-sm"
      data-technical-details
    >
      <summary className="cursor-pointer font-medium">{t.technicalDetails}</summary>
      <p className="mt-2 text-xs text-muted-foreground">{t.technicalNote}</p>
      <dl className="mt-3 grid gap-x-8 gap-y-2 sm:grid-cols-2">
        {rows.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="break-words font-mono text-xs">{value}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}
