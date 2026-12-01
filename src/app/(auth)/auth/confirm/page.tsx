import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { confirmEmailLinkAction } from "@/app/(auth)/actions";
import { AuthCard } from "@/components/auth/auth-card";
import { SubmitButton } from "@/components/auth/submit-button";
import { fr } from "@/lib/i18n/fr";
import { routes, safeRedirectPath } from "@/lib/routes";

export const metadata: Metadata = {
  title: fr.auth.confirm.title,
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

const single = (value: string | string[] | undefined) => (typeof value === "string" ? value : "");

/**
 * Page d'atterrissage des liens envoyés par email. Elle n'utilise pas le jeton à l'ouverture :
 * l'utilisateur confirme par un bouton (voir `confirmEmailLinkAction`).
 */
export default async function ConfirmPage({ searchParams }: { searchParams: SearchParams }) {
  const params = await searchParams;
  const tokenHash = single(params.token_hash);
  const type = single(params.type);
  const code = single(params.code);

  if (!tokenHash && !code) redirect(`${routes.login}?error=auth_link_invalid`);

  const isRecovery = type === "recovery";

  return (
    <AuthCard
      title={isRecovery ? fr.auth.confirm.recoveryTitle : fr.auth.confirm.title}
      subtitle={isRecovery ? fr.auth.confirm.recoveryBody : fr.auth.confirm.body}
    >
      <form action={confirmEmailLinkAction}>
        <input type="hidden" name="token_hash" value={tokenHash} />
        <input type="hidden" name="type" value={type} />
        <input type="hidden" name="code" value={code} />
        <input type="hidden" name="next" value={safeRedirectPath(single(params.next))} />
        <SubmitButton label={fr.auth.confirm.submit} pendingLabel={fr.auth.confirm.pending} />
      </form>
    </AuthCard>
  );
}
