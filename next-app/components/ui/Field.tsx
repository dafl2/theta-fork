"use client";

import { useId, type ReactNode } from "react";
import { cn } from "./cn";

/** The attributes `Field` hands its input, so the label and error belong to it. */
export type FieldInputProps = {
  id: string;
  "aria-describedby"?: string;
  "aria-invalid"?: true;
};

/** A field's name, above it: `Field`'s, and a label a form draws itself (the login card's password, there only on its step). */
export const FIELD_LABEL = "mb-1 block text-sm font-medium text-foreground";

/**
 * A LABELLED FIELD: the label above it and the field's own error under it
 * (WCAG 1.3.1, 3.3.1, 3.3.2).
 * A placeholder is not a label — it is gone once you type and not reliably read
 * out — so a form asking for a name, an address or a password uses this.
 *
 * The error is tied to the input (`aria-describedby`), so a screen reader
 * reads "Adgangskode (mindst 10 tegn)" and then the problem when the field
 * gets focus; it is also announced as it appears (`role="alert"`) and marks
 * the input `aria-invalid`.
 */
export function Field({
  label,
  error,
  className,
  children,
}: {
  label: ReactNode;
  error?: ReactNode;
  className?: string;
  children: (input: FieldInputProps) => ReactNode;
}) {
  const id = useId();
  const errorId = `${id}-error`;
  return (
    <div className={cn("min-w-0", className)}>
      <label htmlFor={id} className={FIELD_LABEL}>
        {label}
      </label>
      {children({ id, "aria-describedby": error ? errorId : undefined, "aria-invalid": error ? true : undefined })}
      {error && (
        <p id={errorId} role="alert" className="mt-1 text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}
