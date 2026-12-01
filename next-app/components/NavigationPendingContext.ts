"use client";

import { createContext, useContext, useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";

/**
 * What `NavigationPending` shares with everything drawn around a page — on its
 * own, so the side menu can read it while `NavigationPending` draws the side
 * menu.
 */

export type Claim = (path: string) => boolean;

export const OutletContext = createContext<{
  /** The address a tapped link is on its way to (path and query), or null. */
  pending: string | null;
  register: (claim: Claim) => () => void;
}>({ pending: null, register: () => () => {} });

/**
 * The address a tapped link is on its way to (path and query), or null — for
 * what is drawn AROUND a page and should already follow it: the chosen tab, a
 * group's card or back link.
 */
export function usePendingNavigation(): string | null {
  return useContext(OutletContext).pending;
}

/**
 * The same address for what is drawn OUTSIDE `NavigationPendingProvider` (the
 * site header): the provider hands it on here, before the screen is painted.
 */
let pendingOutside: string | null = null;
const listeners = new Set<() => void>();
export function sharePendingNavigation(pending: string | null) {
  if (pending === pendingOutside) return;
  pendingOutside = pending;
  listeners.forEach((l) => l());
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The path you are going to, while a link is on its way; else where you are. */
export function useShownPathname(): string {
  const pathname = usePathname();
  const inside = usePendingNavigation();
  const outside = useSyncExternalStore(subscribe, () => pendingOutside, () => null);
  return (inside ?? outside)?.split("?")[0] ?? pathname;
}
