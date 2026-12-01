import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { AnthropicLlmClient } from "@/lib/ai/anthropic-client";
import type { LlmClient } from "@/lib/ai/llm";
import { SimulatedLlmClient } from "@/lib/ai/simulated-client";
import { readAnalysisEnv } from "@/lib/env/server";
import { DOSSIERS } from "./dataset";
import { checkObjectives, type RunRecord } from "./metrics";
import { buildModelReport, renderMarkdown, type ModelReport } from "./report";
import { runDossier } from "./runner";

/**
 * Évaluation du moteur sur les dossiers fictifs A à H.
 *
 *   npm run benchmark                    vrai modèle (ANTHROPIC_API_KEY et ANTHROPIC_MODEL requis)
 *   BENCHMARK_SIMULATED=1 npm run benchmark   client simulé : valide l'outillage, ne mesure rien
 *
 * Variables : BENCHMARK_DOSSIERS=A,E (sous-ensemble), BENCHMARK_RUNS=3 (stabilité),
 * BENCHMARK_STRICT=1 (échec si un objectif n'est pas atteint).
 * Si ANTHROPIC_EVAL_MODEL est défini, les deux modèles sont évalués et comparés.
 */

const simulated = process.env.BENCHMARK_SIMULATED === "1";
const runs = Math.max(1, Math.min(5, Number(process.env.BENCHMARK_RUNS ?? "1") || 1));
const selection = (process.env.BENCHMARK_DOSSIERS ?? "")
  .split(",")
  .map((id) => id.trim().toUpperCase())
  .filter(Boolean);
const dossiers = DOSSIERS.filter(
  (dossier) => selection.length === 0 || selection.includes(dossier.id),
);

type Target = { llm: LlmClient; role: ModelReport["role"] };

function targets(): Target[] {
  if (simulated) return [{ llm: new SimulatedLlmClient(), role: "simulated" }];
  const env = readAnalysisEnv();
  if (!env.ok) {
    throw new Error(
      `Benchmark impossible : ${env.issues.map((issue) => `${issue.variable} ${issue.problem}`).join(", ")}. ` +
        "Aucun modèle n'est choisi par défaut. Pour valider uniquement l'outillage : BENCHMARK_SIMULATED=1.",
    );
  }
  const { anthropicApiKey, anthropicModel, anthropicEvalModel } = env.value;
  const list: Target[] = [
    { llm: new AnthropicLlmClient(anthropicApiKey, anthropicModel), role: "operational" },
  ];
  if (anthropicEvalModel && anthropicEvalModel !== anthropicModel) {
    list.push({
      llm: new AnthropicLlmClient(anthropicApiKey, anthropicEvalModel),
      role: "evaluation",
    });
  }
  return list;
}

describe("évaluation sur les dossiers fictifs", () => {
  it("analyse chaque dossier, mesure les écarts et écrit le rapport", async () => {
    const reports: ModelReport[] = [];
    const details: Record<string, unknown> = {};

    for (const { llm, role } of targets()) {
      // Le modèle configuré doit exister : sinon l'évaluation s'arrête, sans substitution.
      await llm.verifyModel();
      const records: RunRecord[] = [];
      for (const dossier of dossiers) {
        for (let run = 1; run <= runs; run += 1) {
          const { result, ...record } = await runDossier(llm, dossier, run);
          records.push(record);
          details[`${llm.modelName}/${dossier.id}/${run}`] = result;
          const s = record.score;
          console.log(
            s
              ? `[${llm.modelName}] ${dossier.id} #${run} : ${s.verdict.actual} (attendu ${s.verdict.expected}), score ${s.score ?? "—"}, exigences ${s.mandatory.found}/${s.mandatory.expected}, citations ${s.citations.verified}/${s.citations.produced}`
              : `[${llm.modelName}] ${dossier.id} #${run} : ÉCHEC (${record.error})`,
          );
        }
      }
      reports.push(buildModelReport(llm.modelName, role, records));
    }

    const date = new Date().toISOString();
    const markdown = renderMarkdown(reports, dossiers, { date, runsPerDossier: runs });
    const directory = path.resolve(import.meta.dirname, "../../benchmark-reports");
    mkdirSync(directory, { recursive: true });
    const stamp = `${date.replace(/[:.]/g, "-")}${simulated ? "-SIMULE" : ""}`;
    writeFileSync(path.join(directory, `${stamp}.md`), markdown);
    writeFileSync(
      path.join(directory, `${stamp}.json`),
      JSON.stringify({ date, reports, details }, null, 2),
    );
    console.log(`\n${markdown}\nRapport écrit dans benchmark-reports/${stamp}.md`);

    expect(reports.length).toBeGreaterThan(0);
    if (process.env.BENCHMARK_STRICT === "1" && !simulated) {
      for (const report of reports) {
        const unmet = checkObjectives(report.aggregate).filter((check) => !check.met);
        expect(unmet.map((check) => check.name)).toEqual([]);
      }
    }
  });
});
