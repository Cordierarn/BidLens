import Link from "next/link";
import { LogOut } from "lucide-react";
import { signOutAction } from "@/app/(auth)/actions";
import { AiDisclaimer } from "@/components/layout/ai-disclaimer";
import { ConfigError } from "@/components/layout/config-error";
import { Logo } from "@/components/layout/logo";
import { Button } from "@/components/ui/button";
import { requireUser } from "@/lib/auth/session";
import { readPublicEnv } from "@/lib/env/public";
import { isProduction } from "@/lib/env/server";
import { fr } from "@/lib/i18n/fr";
import { routes } from "@/lib/routes";

// Rendu à chaque requête : ces pages dépendent de la session et de la configuration
// d'exécution, et ne doivent jamais être figées au build.
export const dynamic = "force-dynamic";

/**
 * Layout de l'espace privé. L'accès est vérifié ici, côté serveur, à chaque requête :
 * le proxy n'est qu'un premier filtre.
 */
export default async function AppLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const env = readPublicEnv();
  if (!env.ok) {
    return (
      <main id="contenu" className="flex flex-1 flex-col items-center justify-center px-4 py-10">
        <ConfigError issues={env.issues} showDetails={!isProduction()} />
      </main>
    );
  }

  const user = await requireUser();

  return (
    <>
      <header className="no-print border-b border-border bg-surface">
        <div className="mx-auto flex h-16 w-full max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
          <div className="flex items-center gap-6">
            <Logo href={routes.dashboard} />
            <nav aria-label={fr.nav.main} className="hidden items-center gap-5 sm:flex">
              <Link
                href={routes.dashboard}
                className="text-sm font-medium text-muted-foreground hover:text-foreground"
              >
                {fr.nav.dashboard}
              </Link>
              <Link
                href={routes.criteria}
                className="text-sm font-medium text-muted-foreground hover:text-foreground"
              >
                {fr.criteria.nav}
              </Link>
            </nav>
          </div>
          <div className="flex min-w-0 items-center gap-3">
            <span
              className="hidden truncate text-sm text-muted-foreground md:inline"
              title={user.email}
            >
              {user.email}
            </span>
            <form action={signOutAction}>
              <Button type="submit" variant="secondary" size="sm">
                <LogOut aria-hidden="true" className="size-4" />
                {fr.nav.logout}
              </Button>
            </form>
          </div>
        </div>
      </header>
      <main id="contenu" className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6">
        {children}
      </main>
      <footer className="border-t border-border">
        <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6">
          <AiDisclaimer className="max-w-3xl" />
        </div>
      </footer>
    </>
  );
}
