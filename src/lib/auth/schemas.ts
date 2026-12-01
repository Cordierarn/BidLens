import { z } from "zod";
import { fr } from "@/lib/i18n/fr";

const v = fr.auth.validation;

/** bcrypt, utilisé par Supabase Auth, ignore les octets au-delà de 72. */
export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 72;

const email = z
  .string({ error: v.emailInvalid })
  .trim()
  .toLowerCase()
  .max(320, v.emailInvalid)
  .pipe(z.email(v.emailInvalid));

const newPassword = z
  .string({ error: v.passwordRequired })
  .min(PASSWORD_MIN_LENGTH, v.passwordTooShort)
  .max(PASSWORD_MAX_LENGTH, v.passwordTooLong);

export const loginSchema = z.object({
  email,
  password: z.string({ error: v.passwordRequired }).min(1, v.passwordRequired).max(1024),
});

export const signupSchema = z.object({
  email,
  password: newPassword,
  companyName: z
    .string()
    .trim()
    .max(200, v.companyNameTooLong)
    .transform((value) => (value.length > 0 ? value : null))
    .nullable(),
});

export const forgotPasswordSchema = z.object({ email });

export const resetPasswordSchema = z
  .object({
    password: newPassword,
    passwordConfirm: z.string({ error: v.passwordMismatch }),
  })
  .refine((data) => data.password === data.passwordConfirm, {
    path: ["passwordConfirm"],
    message: v.passwordMismatch,
  });

export type FieldErrors = Record<string, string>;

/** Premier message d'erreur par champ, pour l'affichage sous chaque saisie. */
export function fieldErrorsFrom(error: z.ZodError): FieldErrors {
  const errors: FieldErrors = {};
  for (const issue of error.issues) {
    const key = issue.path[0];
    if (typeof key === "string" && !(key in errors)) errors[key] = issue.message;
  }
  return errors;
}
