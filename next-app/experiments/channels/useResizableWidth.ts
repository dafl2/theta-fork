"use client";

import { useCallback, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";

const KEY_STEP = 16;

/**
 * A column the reader can widen by dragging its edge (or with the arrow keys
 * once the edge is focused), remembered per browser. `edge` is the side the
 * handle sits on: dragging a right-hand edge rightwards widens the column, a
 * left-hand one the other way. Double-click puts it back.
 *
 * Only ever mounted after hydration (the channel shell and the thread panel
 * both appear on the client), so reading storage in the initialiser cannot
 * disagree with server markup.
 */
export function useResizableWidth(
  storageKey: string,
  { initial, min, max, edge }: { initial: number; min: number; max: number; edge: "left" | "right" },
) {
  const clamp = (w: number) => Math.min(max, Math.max(min, Math.round(w)));
  const [width, setWidth] = useState(() => {
    try {
      const stored = Number(localStorage.getItem(storageKey));
      return stored ? clamp(stored) : initial;
    } catch {
      return initial;
    }
  });
  const latest = useRef(width);
  const drag = useRef<{ x: number; width: number } | null>(null);

  const apply = (w: number, persist: boolean) => {
    latest.current = w;
    setWidth(w);
    if (!persist) return;
    try {
      localStorage.setItem(storageKey, String(w));
    } catch {
      // Holds for this page load.
    }
  };

  // Every way a drag can end, not just pointerup: a cancelled gesture or lost
  // capture (alt-tab mid-drag) sends no pointerup, and a drag left open would
  // resize the column on every later hover.
  const endDrag = () => {
    if (!drag.current) return;
    drag.current = null;
    apply(latest.current, true);
  };

  // What the reader sees, which a CSS cap (`max-w`) can hold narrower than
  // the stored width: a drag or an arrow press starts from there, or the edge
  // would sit still until the stored width came back under the cap.
  const shown = (handle: HTMLElement) => {
    const onScreen = handle.parentElement?.getBoundingClientRect().width;
    return onScreen ? Math.min(latest.current, onScreen) : latest.current;
  };

  // The same cap, kept for `aria-valuenow`: a screen reader should hear the
  // width it would be nudging from, not a remembered one the window can't fit.
  const [onScreen, setOnScreen] = useState<number | null>(null);
  const observeColumn = useCallback((handle: HTMLElement | null) => {
    const column = handle?.parentElement;
    if (!column) return;
    const observer = new ResizeObserver(() => setOnScreen(Math.round(column.getBoundingClientRect().width)));
    observer.observe(column);
    return () => observer.disconnect();
  }, []);

  const handleProps = {
    role: "separator",
    "aria-orientation": "vertical" as const,
    ref: observeColumn,
    "aria-valuenow": onScreen ? Math.min(width, onScreen) : width,
    "aria-valuemin": min,
    "aria-valuemax": max,
    tabIndex: 0,
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      e.preventDefault(); // no text selection while dragging
      e.currentTarget.setPointerCapture(e.pointerId);
      drag.current = { x: e.clientX, width: shown(e.currentTarget) };
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      if (!drag.current) return;
      const dx = e.clientX - drag.current.x;
      apply(clamp(drag.current.width + (edge === "right" ? dx : -dx)), false);
    },
    onPointerUp: endDrag,
    onPointerCancel: endDrag,
    onLostPointerCapture: endDrag,
    onKeyDown: (e: KeyboardEvent<HTMLElement>) => {
      const grow = edge === "right" ? "ArrowRight" : "ArrowLeft";
      const shrink = edge === "right" ? "ArrowLeft" : "ArrowRight";
      if (e.key !== grow && e.key !== shrink) return;
      e.preventDefault();
      apply(clamp(shown(e.currentTarget) + (e.key === grow ? KEY_STEP : -KEY_STEP)), true);
    },
    onDoubleClick: () => apply(initial, true),
  };

  return { width, handleProps };
}

/** The drag strip itself, laid over the column's edge. */
export const RESIZE_HANDLE =
  "hidden lg:block absolute top-0 bottom-0 z-20 w-1.5 cursor-col-resize outline-none transition-colors hover:bg-primary/40 focus-visible:bg-primary/60";
