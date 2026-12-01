import { useSyncExternalStore } from "react";
import { vi } from "vitest";

/**
 * `next/navigation` for the create page's tests, where the page reads where
 * it is from the URL: `useSearchParams` follows `history.pushState`,
 * `replaceState` and popstate, as Next 16's does in the browser.
 */
export const push = vi.fn();

const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());
for (const method of ["pushState", "replaceState"] as const) {
  const original = window.history[method].bind(window.history);
  window.history[method] = (...args: Parameters<History["pushState"]>) => {
    original(...args);
    notify();
  };
}
window.addEventListener("popstate", notify);
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export const navigation = {
  useRouter: () => ({ push, replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(useSyncExternalStore(subscribe, () => window.location.search)),
};
