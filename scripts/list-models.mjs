/**
 * Liste les modèles réellement disponibles pour la clé ANTHROPIC_API_KEY, afin de choisir la
 * valeur de ANTHROPIC_MODEL sans deviner d'identifiant.
 *
 *   npm run models
 *
 * La clé n'est jamais affichée. Aucun modèle n'est sélectionné automatiquement.
 */
import Anthropic from "@anthropic-ai/sdk";

const apiKey = process.env.ANTHROPIC_API_KEY;
if (!apiKey) {
  console.error(
    "ANTHROPIC_API_KEY est absente. Renseignez-la dans .env.local (ou dans les variables de l'environnement), puis relancez.",
  );
  process.exit(2);
}

const client = new Anthropic({ apiKey, maxRetries: 1 });
const configured = process.env.ANTHROPIC_MODEL ?? null;
const evaluation = process.env.ANTHROPIC_EVAL_MODEL ?? null;

try {
  const models = [];
  for await (const model of client.models.list({ limit: 100 })) models.push(model);
  models.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  console.log(`${models.length} modèle(s) disponible(s) pour cette clé :\n`);
  for (const model of models) {
    const marks = [
      model.id === configured ? "← ANTHROPIC_MODEL" : "",
      model.id === evaluation ? "← ANTHROPIC_EVAL_MODEL" : "",
    ].filter(Boolean);
    console.log(
      `${model.id.padEnd(40)} ${String(model.display_name ?? "").padEnd(28)} ${String(model.created_at ?? "").slice(0, 10)} ${marks.join(" ")}`,
    );
  }
  for (const [name, value] of [
    ["ANTHROPIC_MODEL", configured],
    ["ANTHROPIC_EVAL_MODEL", evaluation],
  ]) {
    if (value && !models.some((model) => model.id === value)) {
      console.log(`\nATTENTION : ${name}=${value} ne figure pas dans cette liste.`);
    }
  }
  if (!configured) {
    console.log(
      "\nANTHROPIC_MODEL n'est pas défini : recopiez l'identifiant exact du modèle retenu. Aucun modèle n'est choisi par défaut.",
    );
  }
} catch (error) {
  const status = error && typeof error === "object" && "status" in error ? error.status : null;
  console.error(
    status === 401
      ? "Clé refusée par l'API (401) : vérifiez ANTHROPIC_API_KEY."
      : `Impossible de lister les modèles${status ? ` (statut ${status})` : ""}.`,
  );
  process.exit(1);
}
