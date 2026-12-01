import { useSyncExternalStore } from "react";

const neverChanges = () => () => {};
const onClient = () => true;
const onServer = () => false;

/**
 * "Are we past the server render yet?" — false on the server AND for the
 * hydrating render in the browser, true from the render right after.
 *
 * `useSyncExternalStore` with a never-firing subscription is the hydration-safe
 * way to ask: React uses the server snapshot while hydrating, then swaps in the
 * client one, which is exactly one extra render and no `useEffect` setState
 * for the lint rule to object to.
 *
 * Reach for it when a value the browser can know before hydration — a cached
 * query, the clock, `navigator` — would otherwise make the first client render
 * differ from the HTML.
 */
export function useHydrated(): boolean {
  return useSyncExternalStore(neverChanges, onClient, onServer);
}
