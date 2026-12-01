"use client";

import { useLayoutEffect, useState, type CSSProperties } from "react";

/**
 * THE MARK ON THE CHOSEN OPTION, AS ONE THING THAT MOVES — the purple bar under
 * a tab row (`TabRow`), the lifted chip in a segmented control (`Segmented`).
 * Choosing another option slides the mark across to it, so the eye follows
 * the choice from where it was to where it is (NN/g: animation that shows
 * where something went is "functional", not decoration).
 *
 * Measured from the chosen element (`selector`, inside `container`, whose
 * child it must be positioned against) whenever `activeKey` changes and
 * whenever the container changes size. Until the first measurement — the
 * server's HTML, the first paint — `style` is null and the chosen option
 * draws its own mark, so nothing arrives late; from then on it is the moving
 * mark that shows.
 */
export function useSlidingMarker(
  container: HTMLElement | null,
  selector: string,
  activeKey: string,
): CSSProperties | null {
  const [style, setStyle] = useState<CSSProperties | null>(null);

  useLayoutEffect(() => {
    if (!container) return;
    const measure = () => {
      const chosen = container.querySelector<HTMLElement>(selector);
      setStyle(
        chosen
          ? { width: chosen.offsetWidth, transform: `translateX(${chosen.offsetLeft}px)` }
          : null,
      );
    };
    measure();
    // A font arriving, a window resized, a count appearing on a tab.
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    for (const child of Array.from(container.children)) observer.observe(child);
    return () => observer.disconnect();
  }, [container, selector, activeKey]);

  return style;
}
