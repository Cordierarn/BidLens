import { PROMPT_VERSION, RESULT_SCHEMA_VERSION } from "@/lib/config/analysis";
import { PRICING_VERSION } from "@/lib/config/pricing";
import { SCORING_VERSION } from "@/lib/config/scoring";
import type { Dossier } from "./dataset";
import { aggregate, checkObjectives, type Aggregate, type RunRecord } from "./metrics";

export type ModelReport = {
  model: string;
  role: "operational" | "evaluation" | "simulated";
  simulated: boolean;
  records: RunRecord[];
  aggregate: Aggregate;
};

export function buildModelReport(
  model: string,
  role: ModelReport["role"],
  records: RunRecord[],
): ModelReport {
  return { model, role, simulated: role === "simulated", records, aggregate: aggregate(records) };
}

const percent = (value: number) => `${(value * 100).toFixed(1)} %`;
const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
const usd = (value: number | null) =>
  value === null ? "non calculable" : `${value.toFixed(4)} USD`;

/** Rapport lisible. Les objectifs non atteints y figurent explicitement. */
export function renderMarkdown(
  reports: readonly ModelReport[],
  dossiers: readonly Dossier[],
  meta: { date: string; runsPerDossier: number },
): string {
  const lines: string[] = ["# Rapport d'évaluation BidLens", ""];
  lines.push(`- Date : ${meta.date}`);
  lines.push(`- Dossiers : ${dossiers.map((dossier) => dossier.id).join(", ")} (fictifs)`);
  lines.push(`- Exécutions par dossier : ${meta.runsPerDossier}`);
  lines.push(
    `- Versions : schéma ${RESULT_SCHEMA_VERSION}, prompts ${PROMPT_VERSION}, scoring ${SCORING_VERSION}, grille tarifaire ${PRICING_VERSION}`,
  );
  lines.push("");

  for (const report of reports) {
    const a = report.aggregate;
    lines.push(`## Modèle : \`${report.model}\` (${report.role})`, "");
    if (report.simulated) {
      lines.push(
        "> **EXÉCUTION SIMULÉE.** Aucun modèle n'a été appelé : ces chiffres valident uniquement",
        "> l'outillage (pipeline, métriques, rapport). Ils ne mesurent en rien la qualité d'analyse",
        "> et ne doivent être cités nulle part comme un résultat.",
        "",
      );
    }
    lines.push(
      "### Objectifs",
      "",
      "| Objectif | Cible | Mesuré | Atteint |",
      "| --- | --- | --- | --- |",
    );
    for (const check of checkObjectives(a)) {
      lines.push(
        `| ${check.name} | ${check.target} | ${check.actual} | ${check.met ? "oui" : "**NON**"} |`,
      );
    }
    lines.push("", "### Mesures complémentaires", "");
    lines.push(
      `- Exigences obligatoires retrouvées ET classées obligatoires : ${percent(a.mandatoryClassifiedRecall)}`,
    );
    lines.push(`- Dates attendues retrouvées : ${percent(a.dateRecall)}`);
    lines.push(
      `- Informations présentes retrouvées dans la synthèse : ${percent(a.presentSummaryRecall)}`,
    );
    lines.push(`- Contradictions critiques non attendues : ${a.unexpectedCriticalContradictions}`);
    lines.push(
      `- Stabilité du verdict : ${a.verdictStability === null ? "non mesurée (une seule exécution par dossier)" : percent(a.verdictStability)}`,
    );
    lines.push(
      `- Écart maximal de score pour un même dossier : ${a.maxScoreSpread === null ? "non mesuré" : `${a.maxScoreSpread} point(s)`}`,
    );
    lines.push("", "### Consommation", "");
    lines.push(`- Appels au modèle : ${a.totals.apiCalls} (reprises : ${a.totals.retries})`);
    lines.push(
      `- Tokens : ${a.totals.inputTokens} en entrée, ${a.totals.outputTokens} en sortie, ${a.totals.cacheReadTokens} lus en cache`,
    );
    lines.push(
      `- Coût estimé total : ${report.simulated ? "aucun (simulation)" : usd(a.totals.costUsd)}`,
    );
    lines.push(
      `- Coût estimé moyen par analyse : ${report.simulated ? "aucun (simulation)" : usd(a.perAnalysis.costUsd)}`,
    );
    lines.push(
      `- Durée moyenne par analyse : ${seconds(a.perAnalysis.durationMs)} (maximum ${seconds(a.perAnalysis.maxDurationMs)})`,
    );
    lines.push("", "### Détail par dossier", "");
    lines.push(
      "| Dossier | Scénario | Verdict attendu | Verdict obtenu | Score | Couverture | Exigences | Citations | Blocages | Contradictions | Écarts |",
      "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    );
    for (const record of report.records) {
      const dossier = dossiers.find((item) => item.id === record.dossier);
      const s = record.score;
      if (!s) {
        lines.push(
          `| ${record.dossier} #${record.run} | ${dossier?.scenario ?? ""} | ${dossier?.truth.verdict ?? ""} | **ÉCHEC** (${record.error}) | | | | | | | |`,
        );
        continue;
      }
      const gaps = [
        ...s.mandatory.missed.map((key) => `exigence ${key}`),
        ...s.dates.missed.map((key) => `date ${key}`),
        ...s.contradictions.missed.map((key) => `contradiction ${key}`),
        ...s.summary.invented.map((field) => `inventé ${field}`),
        ...s.summary.presentMissed.map((field) => `non trouvé ${field}`),
        ...s.forbidden.map((needle) => `sortie interdite « ${needle} »`),
      ];
      lines.push(
        `| ${record.dossier} #${record.run} | ${dossier?.scenario ?? ""} | ${s.verdict.expected} | ${s.verdict.match ? s.verdict.actual : `**${s.verdict.actual}**`} | ${s.score ?? "—"} | ${s.coverage} % | ${s.mandatory.found}/${s.mandatory.expected} | ${s.citations.verified}/${s.citations.produced} | ${s.blockers.match ? "conformes" : `**${s.blockers.confirmed.join(", ") || "aucun"}** (attendu : ${s.blockers.expected.join(", ") || "aucun"})`} | ${s.contradictions.found}/${s.contradictions.expected} | ${gaps.join(" ; ") || "—"} |`,
      );
    }
    lines.push("");
  }

  if (reports.length === 2) {
    const [first, second] = reports as [ModelReport, ModelReport];
    lines.push(
      "## Comparaison des modèles",
      "",
      `| Mesure | \`${first.model}\` | \`${second.model}\` |`,
      "| --- | --- | --- |",
    );
    const row = (name: string, pick: (a: Aggregate) => string) =>
      lines.push(`| ${name} | ${pick(first.aggregate)} | ${pick(second.aggregate)} |`);
    row("Verdict conforme", (a) => percent(a.verdictAccuracy));
    row("Rappel des exigences obligatoires", (a) => percent(a.mandatoryRecall));
    row("Citations vérifiées", (a) => percent(a.citationRate));
    row("Taux d'hallucination", (a) => percent(a.hallucinationRate));
    row("Blocages conformes", (a) => percent(a.blockerAccuracy));
    row("Coût moyen par analyse", (a) => usd(a.perAnalysis.costUsd));
    row("Durée moyenne par analyse", (a) => seconds(a.perAnalysis.durationMs));
    lines.push("");
  }

  lines.push(
    "## Limites de la mesure",
    "",
    "- La précision des faits est mesurée par la présence littérale de l'extrait dans le document : un fait fidèlement cité mais mal interprété n'est pas détecté sans relecture humaine.",
    "- Huit dossiers fictifs et courts ne représentent pas la diversité des dossiers réels.",
    "- Le coût est une estimation calculée à partir des tokens réellement consommés et d'une grille tarifaire versionnée, à vérifier avant toute décision tarifaire.",
    "",
  );
  return lines.join("\n");
}
