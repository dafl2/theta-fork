"use client";

import { opensElsewhere } from "@/lib/opensElsewhere";
import { createContext, useContext, useState, type MouseEvent, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { keepScrollOnArrival } from "@/lib/routeHistory";
import { markTap } from "@/lib/loadClock";
import { usePendingNavigation } from "./NavigationPendingContext";
import { scrollBehavior } from "@/lib/scrollBehavior";

/**
 * A TAB ANSWERS THE TAP AT ONCE. Following a tab is a server round trip
 * before the router shows anything — with no prefetch (the dev server) and a
 * page that reads on the server (the group feed's posts), that was a pause
 * with nothing on screen, which reads as a tap that did not register. So the
 * tapped tab is marked as the current one immediately, it slides to the middle
 * of its row, and the page area shows placeholders (`isPending`) until the
 * new address arrives — then everything is the router's again.
 *
 * One per group page (`GroupLayoutClient`), shared by the group card's tabs
 * and the admin pages' tab row on a phone.
 */
type Pending = { href: string; label?: string };

const PendingTabContext = createContext<{
  pending: Pending | null;
  setPending: (pending: Pending | null) => void;
}>({ pending: null, setPending: () => {} });

export function PendingTabProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [pending, setPending] = useState<Pending | null>(null);
  // Arrived: adjusted during render, so the new page never paints under a
  // stale placeholder.
  const [shownFor, setShownFor] = useState(pathname);
  if (shownFor !== pathname) {
    setShownFor(pathname);
    setPending(null);
  }
  return (
    <PendingTabContext.Provider value={{ pending, setPending }}>{children}</PendingTabContext.Provider>
  );
}

/**
 * The tab that was tapped and whose page has not arrived yet, if any — its
 * address, and its label (an admin page's placeholder titles itself with it).
 */
export function usePendingTab(): Pending | null {
  return useContext(PendingTabContext).pending;
}

/**
 * For a row of tab links: `current` is the address to mark as the current tab
 * (the tapped one while it loads), and `onTabClick` goes on each link.
 */
export function useTabRow() {
  const pathname = usePathname();
  const { pending, setPending } = useContext(PendingTabContext);
  // A link from elsewhere on the page (a group's faces, to Medlemmer) marks
  // its tab at once as well.
  const incoming = usePendingNavigation()?.split("?")[0];
  return {
    current: pending?.href ?? incoming ?? pathname,
    onTabClick(e: MouseEvent<HTMLAnchorElement>, href: string, label?: string) {
      // The row centres the tab itself once the bar has slid to it (`TabRow`).
      // THE PAGE STAYS WHERE IT IS: the tab links pass `scroll={false}`, so
      // the router does not jump to the top of the new page, and the arrival
      // is marked so our own to-the-top on every link (`RouteHistory`) holds
      // off too. Only when the
      // row itself has gone up under the header does the page move — just far
      // enough to bring the row back below it, so the new page starts in view.
      // The header's HEIGHT, not where it is now: on a phone it may be slid
      // away, and the scroll back up brings it back over the row.
      const header = document.querySelector("header")?.offsetHeight ?? 0;
      const top = e.currentTarget.getBoundingClientRect().top;
      if (top < header) window.scrollBy({ top: top - header - 8, behavior: scrollBehavior() });
      // A new tab or window, or the page you are on: nothing to wait for.
      if (opensElsewhere(e)) return;
      if (href === pathname) return;
      keepScrollOnArrival(href);
      markTap();
      setPending({ href, label });
    },
  };
}
