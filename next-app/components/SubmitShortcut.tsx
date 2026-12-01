"use client";

import type { ReactNode } from "react";
import { useSubmitShortcut } from "@/lib/hooks/useSubmitShortcut";
import { cn } from "./ui/cn";
import { Tooltip } from "./ui/Tooltip";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/cComposer";

function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="inline-block rounded border border-border-strong bg-surface px-1 font-sans text-[0.625rem] leading-[0.9375rem] text-muted-foreground">
      {children}
    </kbd>
  );
}

/**
 * A muted line under an inline composer explaining how to send.
 *
 * Two triggers, answering two different questions.
 *
 * On focus it *teaches* — a standing offer to anyone who has not used the
 * shortcut yet, revealed in pure CSS (so the parent form must carry `group`)
 * and retired once the counter says they have learned it.
 *
 * Once `value` carries a newline it *answers*: the person just pressed the key
 * that sends a message everywhere else and got a linebreak instead, and is owed
 * the reason right then. That is the trigger the pre-port composer had and the
 * one people remember (OSO-525), and it is deliberately not subject to the
 * counter — knowing the shortcut months ago does not help at the moment Enter
 * behaves unexpectedly. It stays rare on its own: most inline comments never
 * contain a linebreak at all.
 *
 * Renders nothing on touch-only devices, which have no modifier key to press.
 */
export function SubmitHint({ value }: { value?: string }) {
  const { modKey, showHint } = useSubmitShortcut();
  const t = useT(m);
  const brokeLine = value?.includes("\n") ?? false;
  if (modKey === null || (!showHint && !brokeLine)) return null;

  return (
    // OPENS TO ITS OWN HEIGHT (a grid row from 0fr to 1fr), not to a fixed
    // `max-h`: on a narrow screen the line wraps to two, and a cap sized for
    // one cut the second in half.
    <div
      aria-hidden="true"
      className={cn(
        "grid transition-[grid-template-rows,opacity] duration-200 motion-reduce:transition-none",
        brokeLine
          ? "grid-rows-[1fr] opacity-100"
          : "grid-rows-[0fr] opacity-0 group-focus-within:grid-rows-[1fr] group-focus-within:opacity-100"
      )}
    >
      <p className="min-h-0 overflow-hidden text-[0.6875rem] text-subtle-foreground">
        <span className="block pl-4 pt-2">
          {t.submitHint((key) => <Kbd>{key}</Kbd>, modKey)}
        </span>
      </p>
    </div>
  );
}

/**
 * Wraps a submit control in a tooltip naming the action and its shortcut
 * (`Tooltip`: on hover and keyboard focus, Escape hides it, the pointer can
 * rest on it). Hidden from assistive tech, which reads the control's own label.
 *
 * `className` places the wrapper: `relative`, or the `absolute …` coordinates
 * the wrapped control used to carry itself (merged over the default, so an
 * `absolute` wins).
 */
export function SubmitTooltip({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className: string;
}) {
  const { modKey } = useSubmitShortcut();

  return (
    <Tooltip
      side="top-end"
      decorative
      data-testid="submit-tooltip"
      className={className}
      layerClassName="z-20"
      bubbleClassName="bg-gray-900 dark:bg-gray-700 text-[0.6875rem] font-normal text-white shadow-lg"
      label={
        <>
          {label}
          {modKey && <span className="ml-1.5 text-subtle-foreground">{`${modKey} + Enter`}</span>}{/* i18n-ignore: a key name */}
        </>
      }
    >
      {children}
    </Tooltip>
  );
}
