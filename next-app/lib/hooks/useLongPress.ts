"use client";

import { useEffect, useRef, type MouseEvent, type PointerEvent } from "react";

/** How long a finger rests before it counts as a hold (Android's long press). */
export const LONG_PRESS_MS = 500;
/** A finger that moves further than this is scrolling, not holding. */
const SLOP_PX = 10;

/**
 * A FINGER'S HOLD (Thea, 2026-11-23: a hold on a message opens the reaction
 * bar on a phone, as in the app). Touch only: a mouse's press is a click. The
 * click that ends a hold is spent, so the hold does not also count as a tap,
 * and the browser's own long-press (text selection, callout, context menu) is
 * kept off the element.
 *
 * The handlers are returned to be called from the element's own, so they
 * combine with other pointer handlers there (`useDoubleTap`).
 */
export function useLongPress(enabled: boolean, onHold: () => void) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const start = useRef<{ x: number; y: number } | null>(null);
  const held = useRef(false);
  const hold = useRef(onHold);
  useEffect(() => {
    hold.current = onHold;
  });
  const stop = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    start.current = null;
  };
  useEffect(() => stop, []);

  return {
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      held.current = false;
      if (!enabled || e.pointerType !== "touch") return;
      start.current = { x: e.clientX, y: e.clientY };
      timer.current = setTimeout(() => {
        held.current = true;
        stop();
        hold.current();
      }, LONG_PRESS_MS);
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      const s = start.current;
      if (s && Math.hypot(e.clientX - s.x, e.clientY - s.y) > SLOP_PX) stop();
    },
    onPointerUp: stop,
    onPointerCancel: stop,
    onContextMenu: (e: MouseEvent<HTMLElement>) => {
      if (enabled && (held.current || start.current)) e.preventDefault();
    },
    onClickCapture: (e: MouseEvent<HTMLElement>) => {
      if (!held.current) return;
      held.current = false;
      e.preventDefault();
      e.stopPropagation();
    },
  };
}
