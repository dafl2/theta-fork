"use client";

import { forwardRef, useState } from "react";
import { cn } from "@/components/ui/cn";
import { Input } from "@/components/ui/Input";
import type { FieldInputProps } from "@/components/ui/Field";

/** The login code's length (the backend's: six digits, `auth/tokens.ts`). */
export const CODE_LENGTH = 6;

/**
 * THE CODE FROM THE MAIL, AS SIX BOXES (Figma "Check email", 2026-11-27).
 *
 * ONE real field under six drawn boxes, not six fields: a phone's "from
 * Messages/Mail" suggestion (`one-time-code`), a paste of the whole code and a
 * screen reader all meet one input that holds the whole code, and Backspace
 * simply deletes. The boxes show its digits and where the next one goes; the
 * field itself is see-through over them and takes every tap.
 *
 * Only digits are kept: a code pasted with a space in the middle still fits.
 */
export const CodeBoxes = forwardRef<
  HTMLInputElement,
  FieldInputProps & { value: string; onChange: (code: string) => void; disabled?: boolean; autoFocus?: boolean }
>(function CodeBoxes({ value, onChange, disabled, autoFocus, ...field }, ref) {
  const [focused, setFocused] = useState(false);
  const next = Math.min(value.length, CODE_LENGTH - 1);
  return (
    <div className={cn("relative", disabled && "opacity-50")}>
      <div aria-hidden="true" className="flex gap-2">
        {Array.from({ length: CODE_LENGTH }, (_, i) => {
          const here = focused && i === next;
          return (
            <div
              key={i}
              className={cn(
                "flex aspect-square min-w-0 flex-1 items-center justify-center rounded-control border bg-surface-2 text-xl font-medium text-foreground",
                "forced-colors:border-[color:CanvasText]",
                here ? "border-transparent ring-2 ring-ring forced-colors:border-[color:Highlight] forced-colors:border-2" : "border-border",
              )}
            >
              {value[i] ?? ""}
            </div>
          );
        })}
      </div>
      <Input
        {...field}
        ref={ref}
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        pattern="[0-9]*"
        required
        // Six or the browser says the code is not finished, before the server is asked.
        minLength={CODE_LENGTH}
        autoFocus={autoFocus}
        disabled={disabled}
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, "").slice(0, CODE_LENGTH))}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        // See-through but there: it is what is tapped, typed into and read out.
        // `disabled:opacity-0` too: `Input`'s own `disabled:opacity-50` showed the
        // code, small, over the first box while it was being checked.
        className="absolute inset-0 h-full w-full cursor-text border-0 p-0 opacity-0 disabled:opacity-0"
      />
    </div>
  );
});
