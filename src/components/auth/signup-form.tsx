"use client";

import { useActionState } from "react";
import { signUpAction } from "@/app/(auth)/actions";
import { FormMessage } from "@/components/auth/form-message";
import { SubmitButton } from "@/components/auth/submit-button";
import { FormField } from "@/components/ui/form-field";
import { initialAuthFormState } from "@/lib/auth/form-state";
import { PASSWORD_MAX_LENGTH, PASSWORD_MIN_LENGTH } from "@/lib/auth/schemas";
import { fr } from "@/lib/i18n/fr";

export function SignupForm() {
  const [state, action] = useActionState(signUpAction, initialAuthFormState);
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
      <FormField
        name="companyName"
        type="text"
        label={t.fields.companyName}
        hint={t.fields.companyNameHint}
        autoComplete="organization"
        maxLength={200}
        defaultValue={state.values?.companyName}
        error={state.fieldErrors?.companyName}
      />
      <FormField
        name="password"
        type="password"
        label={t.fields.password}
        hint={t.fields.passwordHint}
        autoComplete="new-password"
        minLength={PASSWORD_MIN_LENGTH}
        maxLength={PASSWORD_MAX_LENGTH}
        required
        error={state.fieldErrors?.password}
      />
      <SubmitButton label={t.signup.submit} pendingLabel={t.signup.pending} />
      <p className="text-xs leading-5 text-muted-foreground">{t.signup.terms}</p>
    </form>
  );
}
