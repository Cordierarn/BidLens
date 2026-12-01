import Link from "next/link";
import { AiDisclaimer } from "@/components/layout/ai-disclaimer";
import { Logo } from "@/components/layout/logo";
import { buttonClasses } from "@/components/ui/button";
import { fr } from "@/lib/i18n/fr";
import { routes } from "@/lib/routes";

export default function MarketingLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <>
      <header className="border-b border-border bg-surface">
        <nav
          aria-label={fr.nav.main}
          className="mx-auto flex h-16 w-full max-w-6xl items-center justify-between gap-4 px-4 sm:px-6"
        >
          <Logo />
          <div className="flex items-center gap-2">
            <Link href={routes.login} className={buttonClasses({ variant: "ghost", size: "sm" })}>
              {fr.nav.login}
            </Link>
            <Link href={routes.signup} className={buttonClasses({ size: "sm" })}>
              {fr.nav.signup}
            </Link>
          </div>
        </nav>
      </header>
      <main id="contenu" className="flex-1">
        {children}
      </main>
      <footer className="border-t border-border bg-surface">
        <div className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6">
          <AiDisclaimer className="max-w-3xl" />
        </div>
      </footer>
    </>
  );
}
