"use client";

import type { ReactNode } from "react";

/**
 * Regler or Ansøgningsspørgsmål on the create page: its title, what it is for
 * (the form says; the wizard's step already has), then its rows and
 * "+ Tilføj …". `locked` says why it can't be filled in yet, in place of its
 * rows — what was typed is kept for when it can.
 */
export function FormSection({
  title,
  help,
  locked,
  children,
}: {
  title: string;
  help?: ReactNode;
  locked?: string | null;
  children: ReactNode;
}) {
  return (
    <fieldset>
      <legend className="text-sm font-medium text-foreground">{title}</legend>
      {help && <small className="block text-xs text-muted-foreground">{help}</small>}
      {locked ? (
        <small className="mt-1 block text-xs text-subtle-foreground">{locked}</small>
      ) : (
        <div className="mt-2">{children}</div>
      )}
    </fieldset>
  );
}
