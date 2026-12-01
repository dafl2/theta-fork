import { opensElsewhere } from "./opensElsewhere";

/**
 * WHERE A CLICK ON A LINK TAKES THE READER, inside the app: the link and the
 * address it leaves this page for (path and query), or null for anything else.
 * Not a modified click (a new tab or window), a link to another window, a
 * download, another site or `/api/`, nor the page you are on (a filter, a
 * `#…`, back to its top). Shared by `NavigationPending` (which answers the tap)
 * and `useUnsavedChangesGuard` (which asks first), so the two agree on what
 * "leaving" is.
 */
export function linkDestination(event: MouseEvent): { link: HTMLAnchorElement; path: string } | null {
  if (opensElsewhere(event)) return null;
  const link = (event.target as Element | null)?.closest?.("a[href]");
  if (!(link instanceof HTMLAnchorElement)) return null;
  if ((link.target && link.target !== "_self") || link.hasAttribute("download")) return null;
  const url = new URL(link.href);
  if (url.origin !== window.location.origin || url.pathname.startsWith("/api/")) return null;
  if (url.pathname === window.location.pathname) return null;
  return { link, path: url.pathname + url.search };
}
