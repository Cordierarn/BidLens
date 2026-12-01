import type { ErrorCode } from "@/lib/errors/app-error";

type AuthErrorLike = { code?: unknown; status?: unknown; name?: unknown };

const BY_CODE: Record<string, ErrorCode> = {
  invalid_credentials: "auth_invalid_credentials",
  email_not_confirmed: "auth_email_not_confirmed",
  weak_password: "auth_weak_password",
  same_password: "auth_same_password",
  over_request_rate_limit: "auth_rate_limited",
  over_email_send_rate_limit: "auth_rate_limited",
  otp_expired: "auth_link_invalid",
  flow_state_expired: "auth_link_invalid",
  flow_state_not_found: "auth_link_invalid",
  bad_code_verifier: "auth_link_invalid",
  session_not_found: "auth_session_missing",
  session_expired: "auth_session_missing",
  email_address_invalid: "auth_email_invalid",
  email_address_not_authorized: "auth_email_not_deliverable",
  signup_disabled: "auth_signup_disabled",
  email_provider_disabled: "auth_signup_disabled",
};

/** Codes signalant qu'un compte existe déjà : jamais révélés à l'utilisateur (anti-énumération). */
const ACCOUNT_EXISTS_CODES = new Set(["user_already_exists", "email_exists"]);

export function isAccountExistsError(error: unknown): boolean {
  const code = (error as AuthErrorLike | null)?.code;
  return typeof code === "string" && ACCOUNT_EXISTS_CODES.has(code);
}

/**
 * Traduit une erreur Supabase Auth en code d'erreur stable de l'application. Le message
 * technique d'origine n'est jamais renvoyé à l'utilisateur.
 */
export function mapAuthError(error: unknown): ErrorCode {
  if (typeof error !== "object" || error === null) return "unexpected";
  const { code, status, name } = error as AuthErrorLike;

  if (typeof code === "string" && BY_CODE[code]) return BY_CODE[code];
  if (name === "AuthSessionMissingError") return "auth_session_missing";
  if (name === "AuthWeakPasswordError") return "auth_weak_password";
  if (status === 429) return "auth_rate_limited";
  if (name === "AuthRetryableFetchError" || status === 0) return "auth_service_unavailable";
  if (typeof status === "number" && status >= 500) return "auth_service_unavailable";
  return "unexpected";
}
