"use client";

import { useActionState } from "react";
import { saveCriteriaAction, type CriteriaFormState } from "@/app/(app)/settings/criteria/actions";
import { SubmitButton } from "@/components/auth/submit-button";
import { Alert } from "@/components/ui/alert";
import { FormField } from "@/components/ui/form-field";
import { Label } from "@/components/ui/input";
import type { CriteriaSnapshot } from "@/lib/ai/types";
import { fr } from "@/lib/i18n/fr";

const t = fr.criteria;
const initial: CriteriaFormState = { status: "idle" };

function ListField({
  name,
  label,
  value,
  error,
}: {
  name: string;
  label: string;
  value: string;
  error?: string;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={name}>{label}</Label>
      <textarea
        id={name}
        name={name}
        rows={4}
        defaultValue={value}
        aria-invalid={error ? true : undefined}
        aria-describedby={`${name}-hint${error ? ` ${name}-error` : ""}`}
        className="w-full rounded-control border border-border-strong bg-surface px-3 py-2 text-base text-foreground aria-invalid:border-danger"
      />
      <p id={`${name}-hint`} className="text-sm text-muted-foreground">
        {t.listHint}
      </p>
      {error ? (
        <p id={`${name}-error`} className="text-sm font-medium text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

export function CriteriaForm({ criteria }: { criteria: CriteriaSnapshot | null }) {
  const [state, action] = useActionState(saveCriteriaAction, initial);
  const errors = state.fieldErrors ?? {};
  const number = (value: number | null | undefined) =>
    value === null || value === undefined ? "" : String(value);
  // Après une erreur, on réaffiche la saisie de l'utilisateur ; sinon, les critères enregistrés.
  const values: Record<string, string> = state.values ?? {
    expertise: (criteria?.expertise ?? []).join("\n"),
    certifications: (criteria?.certifications ?? []).join("\n"),
    technologies: (criteria?.technologies ?? []).join("\n"),
    excluded_sectors: (criteria?.excluded_sectors ?? []).join("\n"),
    geographic_scope: criteria?.geographic_scope ?? "",
    minimum_budget: number(criteria?.minimum_budget),
    maximum_budget: number(criteria?.maximum_budget),
    capacity_notes: criteria?.capacity_notes ?? "",
    minimum_lead_time_days: number(criteria?.minimum_lead_time_days),
  };
  const value = (name: string) => values[name] ?? "";

  return (
    <form action={action} className="flex flex-col gap-5" noValidate>
      {state.status !== "idle" && state.message ? (
        <Alert tone={state.status === "error" ? "danger" : "success"}>{state.message}</Alert>
      ) : null}
      <div className="grid gap-5 md:grid-cols-2">
        <ListField
          name="expertise"
          label={t.expertise}
          value={value("expertise")}
          error={errors.expertise}
        />
        <ListField
          name="technologies"
          label={t.technologies}
          value={value("technologies")}
          error={errors.technologies}
        />
        <ListField
          name="certifications"
          label={t.certifications}
          value={value("certifications")}
          error={errors.certifications}
        />
        <ListField
          name="excluded_sectors"
          label={t.excludedSectors}
          value={value("excluded_sectors")}
          error={errors.excluded_sectors}
        />
      </div>
      <FormField
        name="geographic_scope"
        label={t.geographicScope}
        defaultValue={value("geographic_scope")}
        maxLength={500}
        error={errors.geographic_scope}
      />
      <div className="grid gap-5 md:grid-cols-3">
        <FormField
          name="minimum_budget"
          label={t.minimumBudget}
          inputMode="decimal"
          defaultValue={value("minimum_budget")}
          error={errors.minimum_budget}
        />
        <FormField
          name="maximum_budget"
          label={t.maximumBudget}
          inputMode="decimal"
          defaultValue={value("maximum_budget")}
          error={errors.maximum_budget}
        />
        <FormField
          name="minimum_lead_time_days"
          label={t.minimumLeadTime}
          inputMode="numeric"
          defaultValue={value("minimum_lead_time_days")}
          error={errors.minimum_lead_time_days}
        />
      </div>
      <FormField
        name="capacity_notes"
        label={t.capacityNotes}
        hint={t.capacityHint}
        defaultValue={value("capacity_notes")}
        maxLength={2000}
        error={errors.capacity_notes}
      />
      <div className="max-w-xs">
        <SubmitButton label={t.save} pendingLabel={t.saving} />
      </div>
      <p className="text-sm text-muted-foreground">{t.snapshotNote}</p>
    </form>
  );
}
