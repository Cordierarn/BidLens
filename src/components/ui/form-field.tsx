import type { InputHTMLAttributes } from "react";
import { Input, Label } from "./input";

type FormFieldProps = Omit<InputHTMLAttributes<HTMLInputElement>, "id"> & {
  /** Sert d'identifiant et de nom de champ. */
  name: string;
  label: string;
  hint?: string;
  error?: string;
};

/** Champ de formulaire accessible : libellé, aide et erreur reliés à la saisie. */
export function FormField({ name, label, hint, error, ...inputProps }: FormFieldProps) {
  const hintId = hint ? `${name}-hint` : undefined;
  const errorId = error ? `${name}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(" ") || undefined;

  return (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={name}>{label}</Label>
      <Input
        id={name}
        name={name}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        {...inputProps}
      />
      {hint ? (
        <p id={hintId} className="text-sm text-muted-foreground">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={errorId} className="text-sm font-medium text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
