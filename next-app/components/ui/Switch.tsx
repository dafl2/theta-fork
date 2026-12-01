"use client";

import { useState } from "react";
import { cn } from "./cn";

/**
 * THE APP'S ONE ON/OFF SWITCH. There used to be three designs across twelve
 * hand-built copies; this is the "small knob" one (a 16px knob, 4px from the
 * track's edge), everywhere.
 *
 * HIGH CONTRAST. Windows' forced colours drop background colours, and a
 * switch drawn only with fills vanished — track and knob both. Here it opts
 * out of the forced palette (`forced-color-adjust: none`, inherited by the
 * knob) and paints itself in system colours instead: a `ButtonText` outline
 * round the track, the knob in `ButtonText` when off, and when on a
 * `Highlight` track with a `HighlightText` knob. Disabled is `GrayText`.
 *
 * NOT KNOWN YET (`unknown`, while the setting loads): an empty grey track, no
 * knob — rather than "off", which then flipped to "on" as the setting arrived
 * and read as a flicker. When it is known the knob fades in where it belongs,
 * without sliding there.
 */
export function Switch({
  checked,
  onChange,
  disabled = false,
  muted = false,
  unknown = false,
  id,
  className,
  ...aria
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  /** On, but not in effect (e.g. push is on but this device cannot receive
   *  it): a washed-out "on" so it is never mistaken for working. */
  muted?: boolean;
  /** The setting has not loaded yet: no knob, and not pressable. */
  unknown?: boolean;
  id?: string;
  className?: string;
  "aria-label"?: string;
  "aria-labelledby"?: string;
  "aria-describedby"?: string;
  title?: string;
}) {
  // Once unknown, the knob arrives by fading in, in place.
  const [wasUnknown, setWasUnknown] = useState(unknown);
  if (unknown && !wasUnknown) setWasUnknown(true);
  const on = checked && !unknown;
  return (
    <button
      type="button"
      role="switch"
      id={id}
      aria-checked={on}
      // Not pressable while unknown, but not drawn dimmed either: the empty
      // track is the whole message, and nothing should brighten on arrival.
      aria-busy={unknown || undefined}
      aria-disabled={unknown || undefined}
      disabled={disabled}
      onClick={() => {
        if (!unknown) onChange(!checked);
      }}
      {...aria}
      className={cn(
        "relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors",
        "disabled:opacity-50 disabled:cursor-not-allowed",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-500",
        // Off (and not known yet): gray-300 in light mode — the page's gray-100
        // all but hid the track, leaving a white knob on its own.
        on ? (muted ? "bg-violet-300 dark:bg-violet-900" : "bg-violet-600") : "bg-[#858d9a] dark:bg-[#6b7280]",
        // High contrast: its own system colours, never invisible.
        "forced-colors:forced-color-adjust-none forced-colors:outline forced-colors:outline-[color:ButtonText]",
        on ? "forced-colors:bg-[color:Highlight]" : "forced-colors:bg-[color:Canvas]",
        "forced-colors:disabled:outline-[color:GrayText] forced-colors:disabled:opacity-100",
        className,
      )}
    >
      {!unknown && (
        <span
          aria-hidden
          className={cn(
            "inline-block h-4 w-4 rounded-full bg-white transition-transform",
            wasUnknown && "animate-fade-in",
            on ? "translate-x-6" : "translate-x-1",
            on ? "forced-colors:bg-[color:HighlightText]" : "forced-colors:bg-[color:ButtonText]",
            disabled && "forced-colors:bg-[color:GrayText]",
          )}
        />
      )}
    </button>
  );
}
