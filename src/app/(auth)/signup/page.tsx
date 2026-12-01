import type { Metadata } from "next";
import Link from "next/link";
import { AuthCard } from "@/components/auth/auth-card";
import { SignupForm } from "@/components/auth/signup-form";
import { fr } from "@/lib/i18n/fr";
import { routes } from "@/lib/routes";

export const metadata: Metadata = { title: fr.auth.signup.title };

export default function SignupPage() {
  return (
    <AuthCard
      title={fr.auth.signup.title}
      subtitle={fr.auth.signup.subtitle}
      footer={
        <>
          {fr.auth.signup.hasAccount}{" "}
          <Link href={routes.login} className="font-medium text-primary hover:underline">
            {fr.nav.login}
          </Link>
        </>
      }
    >
      <SignupForm />
    </AuthCard>
  );
}
