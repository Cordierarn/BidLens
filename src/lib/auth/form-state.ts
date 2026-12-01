import type { FieldErrors } from "./schemas";

/** État renvoyé par les actions serveur d'authentification (jamais de mot de passe). */
export type AuthFormState = {
  status: "idle" | "error" | "success";
  message?: string;
  fieldErrors?: FieldErrors;
  values?: { email?: string; companyName?: string };
};

export const initialAuthFormState: AuthFormState = { status: "idle" };
