import type { Metadata } from "next";
import Link from "next/link";
import { AuthCard } from "@/components/auth/auth-card";
import { LoginForm } from "@/components/auth/login-form";
import { Alert } from "@/components/ui/alert";
import { isErrorCode, userMessage } from "@/lib/errors/app-error";
import { fr } from "@/lib/i18n/fr";
import { routes, safeRedirectPath } from "@/lib/routes";

export const metadata: Metadata = { title: fr.auth.login.title };

type SearchParams = Promise<{ next?: string | string[]; error?: string | string[] }>;

export default async function LoginPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const next = typeof params.next === "string" ? safeRedirectPath(params.next) : undefined;
  // Seuls les codes du catalogue sont affichés : le paramètre d'URL n'est jamais rendu tel quel.
  const error = typeof params.error === "string" && isErrorCode(params.error) ? params.error : null;

  return (
    <AuthCard
      title={fr.auth.login.title}
      subtitle={fr.auth.login.subtitle}
      footer={
        <>
          {fr.auth.login.noAccount}{" "}
          <Link href={routes.signup} className="font-medium text-primary hover:underline">
            {fr.nav.signup}
          </Link>
        </>
      }
    >
      {error ? (
        <Alert tone="danger" className="mb-4">
          {userMessage(error)}
        </Alert>
      ) : null}
      <LoginForm next={next} />
    </AuthCard>
  );
}
