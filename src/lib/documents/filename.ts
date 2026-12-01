import type { DocumentFormat } from "./formats";

const MAX_BASE_LENGTH = 80;

/** Format annoncé par l'extension. Information non fiable : sert à l'UX et au contrôle de cohérence. */
export function formatFromFilename(filename: string): DocumentFormat | null {
  const match = /\.([A-Za-z0-9]+)$/.exec(filename.trim());
  const extension = match?.[1]?.toLowerCase();
  if (extension === "pdf") return "pdf";
  if (extension === "docx") return "docx";
  return null;
}

function stripControlCharacters(value: string): string {
  // Caractères de contrôle, séparateurs de ligne Unicode et marques de direction.
  return value.replace(
    /[\x00-\x1f\x7f-\x9f\u{2028}\u{2029}\u{200E}\u{200F}\u{202A}-\u{202E}\u{2066}-\u{2069}]/gu,
    "",
  );
}

function basename(value: string): string {
  return value.split(/[\\/]/).pop() ?? "";
}

/**
 * Nom de fichier d'origine nettoyé pour l'affichage et le stockage en base : sans chemin,
 * sans caractère de contrôle, borné à 255 caractères. Ce n'est PAS le nom utilisé dans Storage.
 */
export function cleanOriginalFilename(filename: string): string {
  const cleaned = stripControlCharacters(basename(filename)).replace(/\s+/g, " ").trim();
  return (cleaned || "document").slice(0, 255);
}

/** Titre par défaut d'une analyse : nom de fichier sans extension, borné à 200 caractères. */
export function titleFromFilename(filename: string): string {
  const cleaned = cleanOriginalFilename(filename)
    .replace(/\.[A-Za-z0-9]{1,5}$/, "")
    .trim();
  return (cleaned || "Document").slice(0, 200);
}

/**
 * Nom d'objet sûr pour Storage : uniquement [a-z0-9-], une seule extension imposée par le
 * format. Aucun séparateur de chemin, point initial, espace ou caractère spécial ne subsiste.
 */
export function safeStorageFilename(filename: string, format: DocumentFormat): string {
  const withoutExtension = basename(filename).replace(/\.[A-Za-z0-9]{1,5}$/, "");
  const base = withoutExtension
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_BASE_LENGTH)
    .replace(/-+$/g, "");
  return `${base || "document"}.${format}`;
}

/** Chemin imposé par le serveur : {user_id}/{analysis_id}/{nom_sûr}. */
export function buildStoragePath(userId: string, analysisId: string, safeFilename: string): string {
  return `${userId}/${analysisId}/${safeFilename}`;
}

/** Affichage d'une taille de fichier en français. */
export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "taille inconnue";
  if (bytes < 1024) return `${bytes} octets`;
  if (bytes < 1024 * 1024)
    return `${(bytes / 1024).toLocaleString("fr-FR", { maximumFractionDigits: 0 })} Ko`;
  return `${(bytes / (1024 * 1024)).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} Mo`;
}
