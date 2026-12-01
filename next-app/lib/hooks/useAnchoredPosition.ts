"use client";

import { useCallback, useEffect, useState } from "react";
import {
  computeAnchoredPosition,
  visualViewportRect,
  type AnchoredPosition,
  type Placement,
} from "@/lib/anchoredPosition";

/**
 * Measures `anchorRef` and keeps a floating panel placed against it — flipping
 * sides and capping its height so it stays on screen. See
 * `lib/anchoredPosition.ts` for the maths.
 *
 * Re-measures on scroll (captured, since the anchor can live inside any
 * scrollable ancestor and scroll doesn't bubble) and on both viewport resize
 * events — the visual-viewport one is what fires when a mobile keyboard opens
 * or closes.
 *
 * A MEASUREMENT THAT SAYS THE SAME THING IS NOT PUBLISHED.
 * `computeAnchoredPosition` is pure and returns a fresh object every call, so a
 * naive `setPos` re-rendered the consumer on EVERY captured scroll event — and
 * "captured on window" is precisely how this hook hears a scroll from a
 * descendant, so any panel that scrolls INSIDE itself re-rendered its whole
 * subtree at scroll rate while the anchor had not moved (OSO-761). Five field
 * comparisons against a whole React render; no consumer keys off the identity.
 */
export function useAnchoredPosition(
  anchorRef: React.RefObject<HTMLElement | null>,
  active: boolean,
  {
    preferred = "above",
    desiredHeight,
    minHeight,
    align,
    width,
    maxWidth,
    revision,
  }: {
    preferred?: Placement;
    desiredHeight: number;
    minHeight?: number;
    align?: "start" | "center";
    /** The panel's own width, for one that does not take the anchor's. */
    width?: number;
    maxWidth?: number;
    /** Re-measure when this changes — pass whatever drives the panel's content. */
    revision?: unknown;
  },
): AnchoredPosition | null {
  const [pos, setPos] = useState<AnchoredPosition | null>(null);

  const measure = useCallback(() => {
    const el = anchorRef.current;
    if (!el || !active) {
      setPos(null);
      return;
    }
    const next = computeAnchoredPosition({
      anchor: el.getBoundingClientRect(),
      viewport: visualViewportRect(),
      preferred,
      desiredHeight,
      minHeight,
      align,
      width,
      maxWidth,
    });
    // `setPos(null)` above needs no such guard: React already bails out when
    // the next state is `Object.is`-equal, which two nulls are and two freshly
    // built objects never are.
    setPos((prev) => (samePosition(prev, next) ? prev : next));
  }, [anchorRef, active, preferred, desiredHeight, minHeight, align, width, maxWidth]);

  useEffect(() => {
    // Position comes from getBoundingClientRect, which is only meaningful
    // after layout — measurement genuinely belongs in an effect.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    measure();
  }, [measure, revision]);

  useEffect(() => {
    if (!active) return;
    const vv = window.visualViewport;
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    vv?.addEventListener("resize", measure);
    vv?.addEventListener("scroll", measure);
    return () => {
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
      vv?.removeEventListener("resize", measure);
      vv?.removeEventListener("scroll", measure);
    };
  }, [active, measure]);

  return pos;
}

/** Every field `AnchoredPosition` carries, so "unchanged" means unchanged. */
function samePosition(
  prev: AnchoredPosition | null,
  next: AnchoredPosition,
): boolean {
  return (
    prev !== null &&
    prev.placement === next.placement &&
    prev.top === next.top &&
    prev.left === next.left &&
    prev.width === next.width &&
    prev.maxHeight === next.maxHeight
  );
}
