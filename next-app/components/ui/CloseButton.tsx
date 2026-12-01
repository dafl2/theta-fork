"use client";

import type { ButtonHTMLAttributes } from "react";
import { useT } from "@/lib/i18n/client";
import common from "@/lib/i18n/messages/common";
import { cn } from "./cn";

/**
 * THE ✕ IN A DIALOG'S TITLE ROW — one look for every web dialog: a bare grey
 * cross to the right of the left-aligned title, no fill until hovered.
 *
 * THE CROSS ON THE CONTENT EDGE, THE CIRCLE IN THE PADDING. The cross is a
 * 12px glyph whose strokes reach the edges of its own box (round caps
 * included), centred in a 32px round target. `-m-2.5` (10px = (32 − 12) / 2)
 * takes that ring back on every side, so in the row's layout the button is
 * just the 12px cross: its right stroke ends where the title column ends,
 * `self-start` plus `titleType` puts its top level with the top of the
 * title's capitals, at the content box's right edge — and the hover circle
 * reaches 10px out into the panel's padding (every panel has ≥ 16px).
 *
 * Named "Luk" / "Close" from `common.close` unless a caller passes its own
 * `aria-label`.
 *
 * Focus is an inset OUTLINE, not a box-shadow ring: Windows high contrast
 * drops box-shadows but repaints outlines in its own colours, and an outline
 * follows the circle's `rounded-full`.
 */
export function CloseButton({
  className,
  titleType = "leading-tight",
  type = "button",
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  /**
   * The title's text size and line height (its classes, e.g. "text-xl
   * leading-tight"). The cross's top is lined up with the top of the title's
   * capital letters, not with its line box: `(1lh − 1cap) / 2` is the space
   * above the capitals in that type (exact for Inter, whose ascent − descent
   * equals its cap height), less the 10px the circle reaches past the cross.
   * The default matches `DialogTitle`.
   */
  titleType?: string;
}) {
  const tc = useT(common);
  return (
    <button
      type={type}
      aria-label={tc.close}
      className={cn(
        "shrink-0 self-start size-8 -m-2.5 mt-[calc((1lh-1cap)/2-0.625rem)] flex items-center justify-center rounded-full text-subtle-foreground hover:text-foreground hover:bg-muted dark:hover:bg-white/15 transition-colors",
        // Held while the dialog's action runs: faded and without the hover
        // circle, as the Annullér it replaced was; GrayText in high contrast.
        "disabled:opacity-40 disabled:pointer-events-none forced-colors:disabled:text-[color:GrayText]",
        "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary forced-colors:focus-visible:outline-[color:Highlight]",
        titleType,
        className,
      )}
      {...props}
    >
      <svg
        width="12"
        height="12"
        viewBox="0 0 14 14"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M13 1 1 13M1 1l12 12" />
      </svg>
    </button>
  );
}
