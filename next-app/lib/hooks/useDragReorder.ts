"use client";

import { useRef, useState, type MouseEvent, type PointerEvent } from "react";

/** Below this many pixels a press on the handle is a click, not a drag. */
const DRAG_THRESHOLD_PX = 4;
/** How close to the list's top or bottom edge the pointer has to be to scroll it. */
const EDGE_PX = 24;
const EDGE_SCROLL_PX = 8;

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

/**
 * DRAG A ROW BY ITS HANDLE TO A NEW PLACE IN A LIST OF EQUAL-HEIGHT ROWS — and
 * a press that does not move is left to be the handle's own click.
 *
 * The rows stay in the DOM in their saved order while the drag lasts: the one
 * held follows the pointer, and the ones it passes step aside by one row
 * (`offset`). Only on release does the order change, through `onMove`, so a
 * drag that is let go where it started changes nothing.
 *
 * `stepRem` is a row's height plus the gap between rows, in rem: the text-size
 * setting scales the root font size and every row with it (OSO-1538), so it is
 * turned into pixels when a drag starts. Near the top or bottom edge of the
 * scrolling list the list scrolls, and the scrolled distance counts as movement.
 */
export function useDragReorder({
  count,
  stepRem,
  onMove,
}: {
  count: number;
  stepRem: number;
  onMove: (from: number, to: number) => void;
}) {
  const [drag, setDrag] = useState<{ index: number; dy: number; px: number } | null>(null);
  const press = useRef<{
    index: number;
    /** `stepRem` in pixels at the root font size this drag started at. */
    px: number;
    y: number;
    scroll: number;
    viewport: HTMLElement | null;
    moved: boolean;
  } | null>(null);
  /** The click that ends a drag is not a click on the handle. */
  const swallowClick = useRef(false);

  const target = drag ? clamp(drag.index + Math.round(drag.dy / drag.px), 0, count - 1) : null;

  function handleProps(index: number) {
    return {
      onPointerDown(e: PointerEvent<HTMLElement>) {
        if (e.button !== 0) return;
        const viewport = e.currentTarget.closest<HTMLElement>(".overflow-y-auto");
        const rootPx = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
        press.current = {
          index,
          px: stepRem * rootPx,
          y: e.clientY,
          scroll: viewport?.scrollTop ?? 0,
          viewport,
          moved: false,
        };
        e.currentTarget.setPointerCapture?.(e.pointerId);
      },
      onPointerMove(e: PointerEvent<HTMLElement>) {
        const p = press.current;
        if (!p) return;
        if (!p.moved && Math.abs(e.clientY - p.y) < DRAG_THRESHOLD_PX) return;
        p.moved = true;
        const v = p.viewport;
        if (v) {
          const r = v.getBoundingClientRect();
          if (e.clientY < r.top + EDGE_PX) v.scrollTop -= EDGE_SCROLL_PX;
          else if (e.clientY > r.bottom - EDGE_PX) v.scrollTop += EDGE_SCROLL_PX;
        }
        const dy = e.clientY - p.y + (v ? v.scrollTop - p.scroll : 0);
        setDrag({ index: p.index, px: p.px, dy: clamp(dy, -p.index * p.px, (count - 1 - p.index) * p.px) });
      },
      onPointerUp() {
        const p = press.current;
        press.current = null;
        if (!p?.moved) return;
        swallowClick.current = true;
        const to = target ?? p.index;
        setDrag(null);
        if (to !== p.index) onMove(p.index, to);
      },
      onPointerCancel() {
        press.current = null;
        setDrag(null);
      },
      onClick(e: MouseEvent<HTMLElement>) {
        if (!swallowClick.current) return;
        swallowClick.current = false;
        e.preventDefault();
        e.stopPropagation();
      },
    };
  }

  /** How far row `i` is drawn from its place while a drag is on. */
  function offset(i: number): number {
    if (!drag || target === null) return 0;
    if (i === drag.index) return drag.dy;
    if (drag.index < target && i > drag.index && i <= target) return -drag.px;
    if (target < drag.index && i >= target && i < drag.index) return drag.px;
    return 0;
  }

  return { dragging: drag?.index ?? null, offset, handleProps };
}
