"use client";

import { useActionState } from "react";
import { updatePasswordAction } from "@/app/(auth)/actions";
import { FormMessage } from "@/components/auth/form-message";
import { SubmitButton } from "@/components/auth/submit-button";
import { FormField } from "@/components/ui/form-field";
import { initialAuthFormState } from "@/lib/auth/form-state";
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "@/lib/auth/schemas";
import { fr } from "@/lib/i18n/fr";

export function ResetPasswordForm() {
  const [state, action] = useActionState(updatePasswordAction, initialAuthFormState);
  const t = fr.auth;

  return (
    <form action={action} className="flex flex-col gap-4" noValidate>
      <FormMessage state={state} />
      <FormField
        name="password"
        type="password"
        label={t.fields.newPassword}
        hint={t.fields.passwordHint}
        autoComplete="new-password"
        minLength={PASSWORD_MIN_LENGTH}
        maxLength={PASSWORD_MAX_LENGTH}
        required
        error={state.fieldErrors?.password}
      />
      <FormField
        name="passwordConfirm"
        type="password"
        label={t.fields.passwordConfirm}
        autoComplete="new-password"
        required
        error={state.fieldErrors?.passwordConfirm}
      />
      <SubmitButton label={t.reset.submit} pendingLabel={t.reset.pending} />
    </form>
  );
}
