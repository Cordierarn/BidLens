import { formatFromFilename } from "./filename";

export type ClientFileIssue = "extension" | "empty" | "tooLarge";

/**
 * Contrôles effectués dans le navigateur avant l'envoi, uniquement pour le confort de
 * l'utilisateur. Ces informations ne sont pas fiables : le serveur revalide tout à partir du
 * contenu réel du fichier.
 */
export function checkFileBeforeUpload(
  file: { name: string; size: number },
  maxBytes: number,
): ClientFileIssue | null {
  if (!formatFromFilename(file.name)) return "extension";
  if (file.size === 0) return "empty";
  if (file.size > maxBytes) return "tooLarge";
  return null;
}
