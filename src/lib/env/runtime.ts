/** Mode d'exécution. Utilisable côté serveur comme côté client (valeur intégrée au build). */
export function isProduction(): boolean {
  return process.env.NODE_ENV === "production";
}
