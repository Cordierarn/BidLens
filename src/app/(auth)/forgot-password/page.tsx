import type { Metadata } from "next";
import Link from "next/link";
import { AuthCard } from "@/components/auth/auth-card";
import { ForgotPasswordForm } from "@/components/auth/forgot-password-form";
import { fr } from "@/lib/i18n/fr";
import { routes } from "@/lib/routes";

export const metadata: Metadata = { title: fr.auth.forgot.title };

export default function ForgotPasswordPage() {
  return (
    <AuthCard
      title={fr.auth.forgot.title}
      subtitle={fr.auth.forgot.subtitle}
      footer={
        <Link href={routes.login} className="font-medium text-primary hover:underline">
          {fr.auth.forgot.backToLogin}
        </Link>
      }
    >
      <ForgotPasswordForm />
    </AuthCard>
  );
}
