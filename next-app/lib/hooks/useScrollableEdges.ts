"use client";

import { useCallback, useEffect, useState } from "react";

/**
 * Whether a horizontally scrolling row has content hidden past its left or
 * right edge — the answer a fade, an arrow or a shadow needs in order to be
 * drawn only when there is in fact something more to see.
 *
 * A callback ref rather than `useRef`, for the same reason
 * `useInfiniteScrollRef` uses one: the row it watches lives behind a condition
 * (`canSeeTabs`), so it mounts long after the state that would otherwise key
 * the effect, and an effect keyed on that state measures nothing.
 *
 * `revision` is the row's CONTENT. A resize event covers the box getting
 * narrower, but a tab appearing — a group's first document, its first
 * sub-group — changes `scrollWidth` without changing anything the window
 * reports, and a stale answer there is a fade over a row with nothing behind
 * it, or no fade over a row that is cut off.
 */
export function useScrollableEdges<T extends HTMLElement>(revision?: unknown) {
  const [node, setNode] = useState<T | null>(null);
  const [edges, setEdges] = useState({ start: false, end: false });

  const measure = useCallback((el: T) => {
    setEdges((prev) => {
      const next = scrollEdges(el.scrollLeft, el.scrollWidth, el.clientWidth);
      return prev.start === next.start && prev.end === next.end ? prev : next;
    });
  }, []);

  useEffect(() => {
    if (!node) return;
    const onChange = () => measure(node);
    onChange();
    node.addEventListener("scroll", onChange, { passive: true });
    window.addEventListener("resize", onChange);
    return () => {
      node.removeEventListener("scroll", onChange);
      window.removeEventListener("resize", onChange);
    };
  }, [node, measure, revision]);

  return { ref: setNode, node, ...edges };
}

/**
 * Whether there is more past each end of a scroll box, along one axis: its
 * scroll position, its content's length and its own. A pixel of slack at each
 * end: the lengths are rounded integers while the position is fractional under
 * a browser zoom or a fractional device pixel ratio, so `position < max` is
 * true by a quarter of a pixel at the far end of a box scrolled all the way —
 * which draws a fade promising content that does not exist.
 */
export function scrollEdges(position: number, scrollSize: number, clientSize: number) {
  const max = scrollSize - clientSize;
  return { start: position > 1, end: position < max - 1 };
}
