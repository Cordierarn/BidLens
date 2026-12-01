import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { StoreError } from "@/lib/analyses/store";
import { getCurrentUser, type CurrentUser } from "@/lib/auth/session";
import { readPublicEnv } from "@/lib/env/public";
import { AppError, ConfigError, userMessage, type ErrorCode } from "@/lib/errors/app-error";
import { logger } from "@/lib/logger";

const STATUS_BY_CODE: Partial<Record<ErrorCode, number>> = {
  unauthenticated: 401,
  forbidden_origin: 403,
  invalid_request: 400,
  validation_failed: 400,
  file_empty: 400,
  file_too_large: 400,
  file_type_invalid: 400,
  quota_exceeded: 403,
  analysis_not_found: 404,
  file_missing: 409,
  analysis_not_ready: 409,
  max_runs_reached: 409,
  ai_not_configured: 503,
  retry_not_allowed: 409,
  too_many_pending: 429,
  rate_limited: 429,
  storage_unavailable: 503,
  config_invalid: 503,
};

const NO_STORE = { "Cache-Control": "private, no-store" };

export function json(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

/** Réponse d'erreur : code stable et message du catalogue, jamais de détail technique. */
export function errorResponse(code: ErrorCode): NextResponse {
  return json({ error: { code, message: userMessage(code) } }, STATUS_BY_CODE[code] ?? 500);
}

function isAllowedOrigin(request: NextRequest): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  const env = readPublicEnv();
  return origin === request.nextUrl.origin || (env.ok && origin === env.value.siteUrl);
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string): boolean {
  return UUID.test(value);
}

/**
 * Enveloppe commune des routes privées : origine vérifiée pour toute requête modifiante,
 * utilisateur authentifié auprès du serveur d'authentification, erreurs converties en codes.
 */
export async function withUser(
  request: NextRequest,
  route: string,
  handler: (user: CurrentUser) => Promise<NextResponse>,
): Promise<NextResponse> {
  try {
    if (request.method !== "GET" && !isAllowedOrigin(request))
      return errorResponse("forbidden_origin");
    const user = await getCurrentUser();
    if (!user) return errorResponse("unauthenticated");
    return await handler(user);
  } catch (error) {
    if (error instanceof ConfigError) {
      logger.error("config_invalid", {
        route,
        variables: error.issues.map((i) => i.variable).join(","),
      });
      return errorResponse("config_invalid");
    }
    if (error instanceof AppError) return errorResponse(error.code);
    logger.error("api_unexpected_error", { route, store: error instanceof StoreError }, error);
    return errorResponse("unexpected");
  }
}
