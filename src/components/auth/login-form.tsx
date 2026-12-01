"use client";

import { useActionState } from "react";
import Link from "next/link";
import { signInAction } from "@/app/(auth)/actions";
import { FormMessage } from "@/components/auth/form-message";
import { SubmitButton } from "@/components/auth/submit-button";
import { FormField } from "@/components/ui/form-field";
import { initialAuthFormState } from "@/lib/auth/form-state";
import { fr } from "@/lib/i18n/fr";
import { routes } from "@/lib/routes";

export function LoginForm({ next }: { next?: string }) {
  const [state, action] = useActionState(signInAction, initialAuthFormState);
  const t = fr.auth;

  return (
    <form action={action} className="flex flex-col gap-4" noValidate>
      <FormMessage state={state} />
      {next ? <input type="hidden" name="next" value={next} /> : null}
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
        name="password"
        type="password"
        label={t.fields.password}
        autoComplete="current-password"
        required
        error={state.fieldErrors?.password}
      />
      <div className="text-right text-sm">
        <Link href={routes.forgotPassword} className="font-medium text-primary hover:underline">
          {t.login.forgot}
        </Link>
      </div>
      <SubmitButton label={t.login.submit} pendingLabel={t.login.pending} />
    </form>
  );
}
