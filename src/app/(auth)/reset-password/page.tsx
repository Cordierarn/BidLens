import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthCard } from "@/components/auth/auth-card";
import { ResetPasswordForm } from "@/components/auth/reset-password-form";
import { getCurrentUser } from "@/lib/auth/session";
import { fr } from "@/lib/i18n/fr";
import { routes } from "@/lib/routes";

export const metadata: Metadata = { title: fr.auth.reset.title };

export default async function ResetPasswordPage() {
  // Accessible uniquement avec une session (ouverte par le lien de réinitialisation).
  const user = await getCurrentUser();
  if (!user) redirect(`${routes.login}?error=auth_link_invalid`);

  return (
    <AuthCard title={fr.auth.reset.title} subtitle={fr.auth.reset.subtitle}>
      <ResetPasswordForm />
    </AuthCard>
  );
}
