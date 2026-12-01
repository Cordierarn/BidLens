"use server";

import { redirect } from "next/navigation";
import { isAccountExistsError, mapAuthError } from "@/lib/auth/errors";
import type { AuthFormState } from "@/lib/auth/form-state";
import {
  fieldErrorsFrom,
  forgotPasswordSchema,
  loginSchema,
  resetPasswordSchema,
  signupSchema,
} from "@/lib/auth/schemas";
import { readPublicEnv } from "@/lib/env/public";
import type { PublicEnv } from "@/lib/env/parse";
import { userMessage, type ErrorCode } from "@/lib/errors/app-error";
import { fr } from "@/lib/i18n/fr";
import { logger } from "@/lib/logger";
import { routes, safeRedirectPath } from "@/lib/routes";
import { createSupabaseServerClient } from "@/lib/supabase/server";

const EMAIL_OTP_TYPES = ["signup", "email", "recovery", "invite", "email_change"] as const;
type EmailOtpType = (typeof EMAIL_OTP_TYPES)[number];

function text(value: FormDataEntryValue | null): string {
  return typeof value === "string" ? value : "";
}

function failure(code: ErrorCode, extra: Partial<AuthFormState> = {}): AuthFormState {
  return { status: "error", message: userMessage(code), ...extra };
}

/** Journalise les erreurs d'authentification inattendues, sans donnée personnelle. */
function reportIfUnexpected(action: string, code: ErrorCode, error: unknown) {
  if (code === "unexpected" || code === "auth_service_unavailable") {
    logger.warn("auth_action_failed", { action, code }, error);
  }
}

function requireConfig(): { ok: true; env: PublicEnv } | { ok: false; state: AuthFormState } {
  const env = readPublicEnv();
  if (env.ok) return { ok: true, env: env.value };
  logger.error("config_invalid", {
    variables: env.issues.map((issue) => issue.variable).join(","),
  });
  return { ok: false, state: failure("config_invalid") };
}

function confirmUrl(env: PublicEnv, next: string): string {
  return `${env.siteUrl}${routes.authConfirm}?next=${encodeURIComponent(next)}`;
}

export async function signInAction(
  _previous: AuthFormState,
  formData: FormData,
): Promise<AuthFormState> {
  const config = requireConfig();
  if (!config.ok) return config.state;

  const values = { email: text(formData.get("email")) };
  const parsed = loginSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
  });
  if (!parsed.success) {
    return failure("validation_failed", { fieldErrors: fieldErrorsFrom(parsed.error), values });
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.signInWithPassword(parsed.data);
  if (error) {
    const code = mapAuthError(error);
    reportIfUnexpected("sign_in", code, error);
    return failure(code, { values });
  }

  redirect(safeRedirectPath(formData.get("next")));
}

export async function signUpAction(
  _previous: AuthFormState,
  formData: FormData,
): Promise<AuthFormState> {
  const config = requireConfig();
  if (!config.ok) return config.state;

  const values = {
    email: text(formData.get("email")),
    companyName: text(formData.get("companyName")),
  };
  const parsed = signupSchema.safeParse({
    email: formData.get("email"),
    password: formData.get("password"),
    companyName: text(formData.get("companyName")),
  });
  if (!parsed.success) {
    return failure("validation_failed", { fieldErrors: fieldErrorsFrom(parsed.error), values });
  }

  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.signUp({
    email: parsed.data.email,
    password: parsed.data.password,
    options: {
      emailRedirectTo: confirmUrl(config.env, routes.dashboard),
      data: parsed.data.companyName ? { company_name: parsed.data.companyName } : {},
    },
  });

  // Un compte existant n'est jamais révélé : même réponse que pour une inscription réussie.
  if (error && !isAccountExistsError(error)) {
    const code = mapAuthError(error);
    reportIfUnexpected("sign_up", code, error);
    return failure(code, { values });
  }

  // Session immédiate uniquement si la confirmation d'email est désactivée côté Supabase.
  if (!error && data.session) redirect(routes.dashboard);

  return { status: "success", message: fr.auth.signup.checkEmail };
}

export async function requestPasswordResetAction(
  _previous: AuthFormState,
  formData: FormData,
): Promise<AuthFormState> {
  const config = requireConfig();
  if (!config.ok) return config.state;

  const values = { email: text(formData.get("email")) };
  const parsed = forgotPasswordSchema.safeParse({ email: formData.get("email") });
  if (!parsed.success) {
    return failure("validation_failed", { fieldErrors: fieldErrorsFrom(parsed.error), values });
  }

  const supabase = await createSupabaseServerClient();
  const { error } = await supabase.auth.resetPasswordForEmail(parsed.data.email, {
    redirectTo: confirmUrl(config.env, routes.resetPassword),
  });

  if (error) {
    const code = mapAuthError(error);
    reportIfUnexpected("password_reset_request", code, error);
    if (code === "auth_rate_limited" || code === "auth_service_unavailable") {
      return failure(code, { values });
    }
  }

  // Réponse identique que le compte existe ou non.
  return { status: "success", message: fr.auth.forgot.sent };
}

export async function updatePasswordAction(
  _previous: AuthFormState,
  formData: FormData,
): Promise<AuthFormState> {
  const config = requireConfig();
  if (!config.ok) return config.state;

  const parsed = resetPasswordSchema.safeParse({
    password: formData.get("password"),
    passwordConfirm: formData.get("passwordConfirm"),
  });
  if (!parsed.success) {
    return failure("validation_failed", { fieldErrors: fieldErrorsFrom(parsed.error) });
  }

  const supabase = await createSupabaseServerClient();
  const { data: userData } = await supabase.auth.getUser();
  if (!userData.user) return failure("auth_session_missing");

  const { error } = await supabase.auth.updateUser({ password: parsed.data.password });
  if (error) {
    const code = mapAuthError(error);
    reportIfUnexpected("password_update", code, error);
    return failure(code);
  }

  redirect(`${routes.dashboard}?notice=password_updated`);
}

/**
 * Valide un lien reçu par email (confirmation d'inscription, réinitialisation).
 * Déclenchée par un bouton et non à l'ouverture du lien : les analyseurs de liens des
 * messageries d'entreprise ne peuvent ainsi pas consommer le jeton à la place de l'utilisateur.
 */
export async function confirmEmailLinkAction(formData: FormData): Promise<void> {
  const failed = `${routes.login}?error=auth_link_invalid`;
  if (!requireConfig().ok) redirect(`${routes.login}?error=config_invalid`);

  const tokenHash = text(formData.get("token_hash"));
  const type = text(formData.get("type"));
  const code = text(formData.get("code"));
  const supabase = await createSupabaseServerClient();

  let error: unknown = null;
  if (tokenHash && (EMAIL_OTP_TYPES as readonly string[]).includes(type)) {
    ({ error } = await supabase.auth.verifyOtp({
      type: type as EmailOtpType,
      token_hash: tokenHash,
    }));
  } else if (code) {
    ({ error } = await supabase.auth.exchangeCodeForSession(code));
  } else {
    redirect(failed);
  }

  if (error) {
    reportIfUnexpected("confirm_link", mapAuthError(error), error);
    redirect(failed);
  }

  // Un lien de réinitialisation mène toujours au choix du nouveau mot de passe.
  redirect(type === "recovery" ? routes.resetPassword : safeRedirectPath(formData.get("next")));
}

export async function signOutAction(): Promise<void> {
  if (requireConfig().ok) {
    const supabase = await createSupabaseServerClient();
    const { error } = await supabase.auth.signOut();
    if (error) reportIfUnexpected("sign_out", mapAuthError(error), error);
  }
  redirect(routes.home);
}
