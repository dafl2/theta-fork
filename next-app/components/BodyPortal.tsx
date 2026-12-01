"use client";

import { createPortal } from "react-dom";

/**
 * For a dialog opened from inside something sticky (the channel sidebar, the
 * site header): a stacking context of its own, where a fixed dialog paints
 * UNDER the main column. Client only, so `document` exists.
 */
export function BodyPortal({ children }: { children: React.ReactNode }) {
  return createPortal(children, document.body);
}
