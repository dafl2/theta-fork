"use client";

import { forwardRef, useId, type InputHTMLAttributes, type ReactNode } from "react";
import { cn } from "./cn";

export interface CheckboxProps extends Omit<InputHTMLAttributes<HTMLInputElement>, "type"> {
  label: ReactNode;
  /** A line of help under the label, e.g. what choosing it costs. Read out as the box's description, not its name. */
  description?: ReactNode;
}

/** A checkbox with its label, and an optional line of help under it. */
export const Checkbox = forwardRef<HTMLInputElement, CheckboxProps>(function Checkbox(
  { label, description, className, disabled, id, ...props },
  ref,
) {
  const fallbackId = useId();
  const inputId = id ?? fallbackId;
  const descriptionId = `${inputId}-description`;
  return (
    <div className={cn("flex items-start gap-2 text-sm text-foreground", disabled && "opacity-50", className)}>
      <input
        ref={ref}
        id={inputId}
        type="checkbox"
        disabled={disabled}
        aria-describedby={description ? descriptionId : undefined}
        className="mt-0.5 h-4 w-4 shrink-0 accent-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed"
        {...props}
      />
      {/* The label fills the row, so the whole width toggles the box, not only the words. */}
      <div className="min-w-0 flex-1">
        <label htmlFor={inputId} className={cn("block", disabled ? "cursor-not-allowed" : "cursor-pointer")}>
          {label}
        </label>
        {description && (
          <p id={descriptionId} className="text-xs text-muted-foreground">
            {description}
          </p>
        )}
      </div>
    </div>
  );
});
