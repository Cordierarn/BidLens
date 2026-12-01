"use client";

import { useActionState } from "react";
import { requestPasswordResetAction } from "@/app/(auth)/actions";
import { FormMessage } from "@/components/auth/form-message";
import { SubmitButton } from "@/components/auth/submit-button";
import { FormField } from "@/components/ui/form-field";
import { initialAuthFormState } from "@/lib/auth/form-state";
import { fr } from "@/lib/i18n/fr";

export function ForgotPasswordForm() {
  const [state, action] = useActionState(requestPasswordResetAction, initialAuthFormState);
  const t = fr.auth;

  if (state.status === "success") return <FormMessage state={state} />;

  return (
    <form action={action} className="flex flex-col gap-4" noValidate>
      <FormMessage state={state} />
      <FormField
        name="email"
        type="email"
        label={t.fields.email}
        autoComplete="email"
        inputMode="email"
        required
        defaultValue={state.values?.email}
        error={state.fieldErrors?.email}
      />
      <SubmitButton label={t.forgot.submit} pendingLabel={t.forgot.pending} />
    </form>
  );
}
