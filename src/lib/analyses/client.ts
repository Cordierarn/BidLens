import type { CreateAnalysisResult } from "./service";
import type { AnalysisView } from "./types";

/** Appels du navigateur vers les routes d'analyse. Aucun secret : uniquement la session. */

export class ApiError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "ApiError";
    this.code = code;
  }
}

async function call<T>(path: string, init: RequestInit, fallbackMessage: string): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      headers: { "Content-Type": "application/json", ...init.headers },
      cache: "no-store",
    });
  } catch {
    throw new ApiError("network", fallbackMessage);
  }
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const error = (body as { error?: { code?: string; message?: string } } | null)?.error;
    throw new ApiError(error?.code ?? "unexpected", error?.message ?? fallbackMessage);
  }
  return body as T;
}

export function createAnalysisRequest(file: { name: string; size: number }, fallback: string) {
  return call<CreateAnalysisResult>(
    "/api/analyses",
    { method: "POST", body: JSON.stringify({ filename: file.name, sizeBytes: file.size }) },
    fallback,
  );
}

export function confirmAnalysisRequest(id: string, fallback: string) {
  return call<{ analysis: AnalysisView }>(
    `/api/analyses/${id}/confirm`,
    { method: "POST" },
    fallback,
  );
}

export function retryAnalysisRequest(id: string, fallback: string) {
  return call<{ analysis: AnalysisView }>(
    `/api/analyses/${id}/retry`,
    { method: "POST" },
    fallback,
  );
}

/** Lance (ou relance) l'analyse IA : la réponse est immédiate, le traitement continue côté serveur. */
export function launchAnalysisRequest(id: string, fallback: string) {
  return call<{ analysis: AnalysisView; job: { id: string } }>(
    `/api/analyses/${id}/analyze`,
    { method: "POST" },
    fallback,
  );
}

export function getAnalysisRequest(id: string, fallback: string) {
  return call<{ analysis: AnalysisView }>(`/api/analyses/${id}`, { method: "GET" }, fallback);
}

export function deleteAnalysisRequest(id: string, fallback: string) {
  return call<{ deleted: boolean }>(`/api/analyses/${id}`, { method: "DELETE" }, fallback);
}

/**
 * Envoie le fichier directement au stockage privé, sans passer par le serveur de
 * l'application, en suivant la progression. Seule la clé publique est utilisée.
 */
export function uploadToSignedUrl(options: {
  url: string;
  contentType: string;
  file: Blob;
  publishableKey: string;
  onProgress: (fraction: number) => void;
  signal: AbortSignal;
}): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("PUT", options.url);
    request.setRequestHeader("apikey", options.publishableKey);
    request.setRequestHeader("authorization", `Bearer ${options.publishableKey}`);
    request.setRequestHeader("content-type", options.contentType);
    request.setRequestHeader("cache-control", "max-age=3600");
    request.setRequestHeader("x-upsert", "false");
    request.upload.onprogress = (event) => {
      if (event.lengthComputable) options.onProgress(event.loaded / event.total);
    };
    request.onload = () => {
      if (request.status >= 200 && request.status < 300) resolve();
      else reject(new ApiError("upload_failed", `upload_failed:${request.status}`));
    };
    request.onerror = () => reject(new ApiError("upload_failed", "upload_failed:network"));
    request.onabort = () => reject(new ApiError("upload_cancelled", "upload_cancelled"));
    options.signal.addEventListener("abort", () => request.abort(), { once: true });
    request.send(options.file);
  });
}
