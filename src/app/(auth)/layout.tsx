import { AiDisclaimer } from "@/components/layout/ai-disclaimer";
import { ConfigError } from "@/components/layout/config-error";
import { Logo } from "@/components/layout/logo";
import { readPublicEnv } from "@/lib/env/public";
import { isProduction } from "@/lib/env/server";

// Rendu à chaque requête : ces pages dépendent de la session et de la configuration
// d'exécution, et ne doivent jamais être figées au build.
export const dynamic = "force-dynamic";

export default function AuthLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  const env = readPublicEnv();

  return (
    <div className="flex flex-1 flex-col">
      <header className="mx-auto flex h-16 w-full max-w-6xl items-center px-4 sm:px-6">
        <Logo />
      </header>
      <main id="contenu" className="flex flex-1 flex-col items-center justify-center px-4 py-10">
        {env.ok ? (
          <div className="w-full max-w-md">{children}</div>
        ) : (
          <ConfigError issues={env.issues} showDetails={!isProduction()} />
        )}
      </main>
      <footer className="mx-auto w-full max-w-2xl px-4 pb-8 text-center">
        <AiDisclaimer />
      </footer>
    </div>
  );
}
