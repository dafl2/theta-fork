"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";

/**
 * FOCUS FOLLOWS THE PAGE (WCAG 2.4.3, OSO-1339). A client-side navigation
 * swaps the page under the reader but leaves the keyboard focus on the link
 * that was pressed, in the header or the side menu that stays. A screen reader
 * says nothing about the new page, and the next Tab goes on through the old
 * menu. A full page load starts at the top of the document; this does the same
 * for the router: after a new path, focus goes to the new page's heading, or
 * to `main` if it has none.
 *
 * It leaves the focus alone when:
 * - the new page placed it itself (a search box, a composer), or the pressed
 *   control is inside `main` and survived the change (a page's own tab row);
 * - a dialog or a drawer holds it.
 * Only the PATH counts: a changed query (a filter, a sort) is the same page.
 */
export function RouteFocus() {
  const pathname = usePathname();
  // The path last seen, not a "first run" flag: StrictMode runs the effect
  // twice on mount, and a flag would take the second run for a navigation.
  const seen = useRef(pathname);

  useEffect(() => {
    if (seen.current === pathname) return;
    seen.current = pathname;
    // After the page's own effects and its first paint, so a page that
    // focuses something itself has done it by now.
    const frame = requestAnimationFrame(() => {
      const main = document.getElementById("indhold");
      if (!main) return;
      const active = document.activeElement;
      if (active && active !== document.body && active.isConnected) {
        if (main.contains(active)) return;
        if (active.closest('[role="dialog"], [aria-modal="true"]')) return;
      }
      const heading = main.querySelector<HTMLElement>("h1");
      const target = heading ?? main;
      if (heading && !heading.hasAttribute("tabindex")) heading.tabIndex = -1;
      target.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [pathname]);

  return null;
}
