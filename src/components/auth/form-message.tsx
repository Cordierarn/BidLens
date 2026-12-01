import { Alert } from "@/components/ui/alert";
import type { AuthFormState } from "@/lib/auth/form-state";

/** Message global d'un formulaire, annoncé aux technologies d'assistance. */
export function FormMessage({ state }: { state: AuthFormState }) {
  if (state.status === "idle" || !state.message) return null;
  return <Alert tone={state.status === "error" ? "danger" : "success"}>{state.message}</Alert>;
}
