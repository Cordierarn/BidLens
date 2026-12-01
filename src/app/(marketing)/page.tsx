import Link from "next/link";
import { FileSearch, Lock, Scale } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { buttonClasses } from "@/components/ui/button";
import { Card, CardDescription, CardTitle } from "@/components/ui/card";
import { readPublicEnv } from "@/lib/env/public";
import { isProduction } from "@/lib/env/server";
import { fr } from "@/lib/i18n/fr";
import { routes } from "@/lib/routes";

const guaranteeIcons = [Lock, FileSearch, Scale];

/**
 * Page d'accueil provisoire (Phase 1). La landing complète — exemple d'analyse fictif,
 * section tarifaire — est prévue en Phase 4.
 */
export default function HomePage() {
  const showConfigBanner = !isProduction() && !readPublicEnv().ok;

  return (
    <>
      {showConfigBanner ? (
        <div className="mx-auto w-full max-w-6xl px-4 pt-4 sm:px-6">
          <Alert tone="warning">{fr.config.devBanner}</Alert>
        </div>
      ) : null}

      <section className="bg-navy text-navy-foreground">
        <div className="mx-auto w-full max-w-6xl px-4 py-16 sm:px-6 sm:py-24">
          <p className="text-sm font-medium uppercase tracking-wider text-navy-muted">
            {fr.home.eyebrow}
          </p>
          <h1 className="mt-4 max-w-3xl text-3xl font-semibold leading-tight tracking-tight sm:text-5xl sm:leading-[1.1]">
            {fr.app.tagline}
          </h1>
          <p className="mt-6 max-w-2xl text-base leading-7 text-navy-muted sm:text-lg">
            {fr.app.description}
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link
              href={routes.signup}
              className={buttonClasses({
                size: "lg",
                className: "bg-[#2f6bff] text-white hover:bg-[#4a80ff]",
              })}
            >
              {fr.home.primaryCta}
            </Link>
            <Link
              href={routes.login}
              className={buttonClasses({
                variant: "secondary",
                size: "lg",
                className: "border-white/25 bg-transparent text-navy-foreground hover:bg-white/10",
              })}
            >
              {fr.home.secondaryCta}
            </Link>
          </div>
        </div>
      </section>

      <section className="mx-auto w-full max-w-6xl px-4 py-14 sm:px-6" aria-labelledby="etapes">
        <h2 id="etapes" className="text-2xl font-semibold tracking-tight">
          {fr.home.stepsTitle}
        </h2>
        <ol className="mt-6 grid gap-4 md:grid-cols-3">
          {fr.home.steps.map((step, index) => (
            <li key={step.title}>
              <Card className="h-full">
                <span className="font-mono text-sm font-semibold text-primary">
                  {String(index + 1).padStart(2, "0")}
                </span>
                <CardTitle className="mt-2">{step.title}</CardTitle>
                <CardDescription className="mt-2">{step.body}</CardDescription>
              </Card>
            </li>
          ))}
        </ol>
      </section>

      <section className="mx-auto w-full max-w-6xl px-4 pb-16 sm:px-6" aria-labelledby="garanties">
        <h2 id="garanties" className="text-2xl font-semibold tracking-tight">
          {fr.home.guaranteesTitle}
        </h2>
        <ul className="mt-6 grid gap-4 md:grid-cols-3">
          {fr.home.guarantees.map((item, index) => {
            const Icon = guaranteeIcons[index] ?? Lock;
            return (
              <li key={item.title}>
                <Card className="h-full">
                  <Icon aria-hidden="true" className="size-5 text-primary" />
                  <CardTitle className="mt-3">{item.title}</CardTitle>
                  <CardDescription className="mt-2">{item.body}</CardDescription>
                </Card>
              </li>
            );
          })}
        </ul>
        <Alert tone="info" className="mt-8">
          {fr.home.preview}
        </Alert>
      </section>
    </>
  );
}
