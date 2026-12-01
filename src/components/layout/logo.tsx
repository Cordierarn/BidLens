import Link from "next/link";
import { ScanSearch } from "lucide-react";
import { fr } from "@/lib/i18n/fr";
import { routes } from "@/lib/routes";
import { cn } from "@/lib/utils";

export function Logo({ href = routes.home, className }: { href?: string; className?: string }) {
  return (
    <Link
      href={href}
      className={cn(
        "inline-flex items-center gap-2 text-lg font-semibold tracking-tight",
        className,
      )}
    >
      <span className="flex size-8 items-center justify-center rounded-control bg-primary text-primary-foreground">
        <ScanSearch aria-hidden="true" className="size-5" />
      </span>
      {fr.app.name}
    </Link>
  );
}
