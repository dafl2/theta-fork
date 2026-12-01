"use client";

import { useEffect, useRef } from "react";

/**
 * A PAGE AREA THAT NEVER SHORTENS UNDER THE READER — AND NO TALLER THAN THAT.
 *
 * A tab change swaps the page under a reader who stays where they are
 * (`PendingTab`). If the new page — or its placeholder — is shorter, the
 * document shrinks under them and the browser pulls them up: the "jump to the
 * top" on a tab tap. A `min-h-dvh` on the page area stopped that, but it also
 * made every page that fits on the screen scroll by everything above it (the
 * header, the group's card, the tab row, the frame's padding).
 *
 * So the floor is where the reader stands instead: the page area is kept just
 * tall enough that the document still reaches the bottom of the screen at the
 * current scroll position. While the page is longer than that, the floor is
 * never what sets its height; it only holds when a shorter page arrives, and
 * it drops again as the reader scrolls up. At the top of a page that fits, the
 * document is exactly the screen — no scroll.
 *
 * Written straight to the node, like `useFillViewport` in `MessengerLayout`:
 * it is a measurement on every scroll, and state would re-render the page.
 */
export function useScrollFloor<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      // Grown or shrunk by however far the document's end is from the bottom
      // of the screen. Unrounded, and from boxes rather than `scrollHeight`
      // (whole pixels): a floor a fraction short shortens the document, the
      // browser pulls the reader up by it, and the next measure is short
      // again — a creep to the top.
      const floor = el.getBoundingClientRect().height + window.innerHeight - document.documentElement.getBoundingClientRect().bottom;
      el.style.minHeight = floor > 0 ? `${floor}px` : "";
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    // Something above the page changed height — the MitID banner arrives after
    // the page, and can be dismissed — so where the page starts moved. Before
    // the paint, so the old floor never shows as a scroll.
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(document.body);
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
    };
  }, []);
  return ref;
}
