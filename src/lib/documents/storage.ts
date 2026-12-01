import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Accès au stockage privé des documents. Toujours côté serveur, avec la clé secrète : le
 * navigateur n'a aucun accès direct au bucket, hormis l'envoi unique autorisé par une URL
 * signée créée ici pour un chemin imposé.
 */

export class StorageUnavailableError extends Error {
  constructor(operation: string, options?: { cause?: unknown }) {
    super(`storage_unavailable:${operation}`, options);
    this.name = "StorageUnavailableError";
  }
}

export type SignedUpload = {
  /** URL complète, temporaire, valable pour un seul envoi vers ce chemin précis. */
  signedUrl: string;
};

export interface DocumentStorage {
  /** Crée une autorisation d'envoi pour ce chemin. L'objet ne doit pas déjà exister. */
  createSignedUpload(path: string): Promise<SignedUpload>;
  /** Taille réelle de l'objet, ou `null` s'il n'existe pas. */
  stat(path: string): Promise<{ sizeBytes: number } | null>;
  download(path: string): Promise<Uint8Array>;
  /**
   * Supprime tous les objets d'un dossier d'analyse puis vérifie qu'il est vide.
   * Renvoie le nombre d'objets supprimés (0 si le dossier était déjà vide).
   */
  removeFolder(folder: string): Promise<number>;
}

function split(path: string): { folder: string; name: string } {
  const index = path.lastIndexOf("/");
  return { folder: path.slice(0, index), name: path.slice(index + 1) };
}

export function folderOf(path: string): string {
  return split(path).folder;
}

export class SupabaseDocumentStorage implements DocumentStorage {
  constructor(
    private readonly client: SupabaseClient,
    private readonly bucket: string,
  ) {}

  private get files() {
    return this.client.storage.from(this.bucket);
  }

  async createSignedUpload(path: string): Promise<SignedUpload> {
    // Sans `upsert` : le jeton ne permet qu'un envoi, et ne peut pas remplacer un fichier déjà
    // reçu (donc jamais un fichier déjà validé).
    const { data, error } = await this.files.createSignedUploadUrl(path);
    if (error || !data) throw new StorageUnavailableError("sign", { cause: error });
    return { signedUrl: data.signedUrl };
  }

  private async list(folder: string) {
    const { data, error } = await this.files.list(folder, { limit: 100 });
    if (error || !data) throw new StorageUnavailableError("list", { cause: error });
    // Les « dossiers » sont listés sans identifiant ; seuls les objets réels nous intéressent.
    return data.filter((entry) => entry.id !== null);
  }

  async stat(path: string): Promise<{ sizeBytes: number } | null> {
    const { folder, name } = split(path);
    const entry = (await this.list(folder)).find((item) => item.name === name);
    if (!entry) return null;
    const size = (entry.metadata as { size?: unknown } | null)?.size;
    if (typeof size !== "number") throw new StorageUnavailableError("stat");
    return { sizeBytes: size };
  }

  async download(path: string): Promise<Uint8Array> {
    const { data, error } = await this.files.download(path);
    if (error || !data) throw new StorageUnavailableError("download", { cause: error });
    return new Uint8Array(await data.arrayBuffer());
  }

  async removeFolder(folder: string): Promise<number> {
    const entries = await this.list(folder);
    if (entries.length === 0) return 0;
    const { error } = await this.files.remove(entries.map((entry) => `${folder}/${entry.name}`));
    if (error) throw new StorageUnavailableError("remove", { cause: error });
    // Vérification : on ne considère la suppression acquise que si le dossier est réellement vide.
    if ((await this.list(folder)).length > 0) throw new StorageUnavailableError("remove_verify");
    return entries.length;
  }
}
