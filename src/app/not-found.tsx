import Link from "next/link";
import { buttonClasses } from "@/components/ui/button";
import { fr } from "@/lib/i18n/fr";
import { routes } from "@/lib/routes";

export default function NotFound() {
  return (
    <main
      id="contenu"
      className="flex flex-1 flex-col items-center justify-center gap-4 p-6 text-center"
    >
      <h1 className="text-2xl font-semibold tracking-tight">{fr.notFound.title}</h1>
      <p className="text-muted-foreground">{fr.notFound.body}</p>
      <Link href={routes.home} className={buttonClasses({ variant: "secondary" })}>
        {fr.nav.backHome}
      </Link>
    </main>
  );
}
