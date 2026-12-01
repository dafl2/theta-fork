import { opensElsewhere } from "./opensElsewhere";

/**
 * THE URL'S `#…`, AS SOMETHING A COMPONENT CAN SUBSCRIBE TO.
 *
 * The browser fires `hashchange` only for its own hash navigations. Next's
 * router moves with `history.pushState`, which fires nothing — so a
 * notification link to `…#kommentar-N` on the post page already open changed
 * the address bar and told no one: the targeted comment stayed folded and
 * unhighlighted. The two history methods are wrapped once to announce
 * themselves; the event goes out on a microtask because Next calls them from
 * an insertion effect, where a listener's state update is not allowed.
 */
const EVENT = "theta:locationchange";
let wrapped = false;
/** Clicks on a link to the exact URL already open — see `getHashVisit`. */
let revisits = 0;

function wrapHistory(): void {
  if (wrapped) return;
  wrapped = true;
  for (const method of ["pushState", "replaceState"] as const) {
    const original = window.history[method].bind(window.history);
    window.history[method] = (...args: Parameters<History["pushState"]>) => {
      original(...args);
      queueMicrotask(() => window.dispatchEvent(new Event(EVENT)));
    };
  }
  /**
   * CLICKING THE SAME NOTIFICATION AGAIN changes nothing in the URL, so no
   * navigation announces it — yet the reader asked to be taken there again.
   * A plain left click on a same-page link whose hash is the current one
   * counts as a new visit.
   */
  document.addEventListener(
    "click",
    (event) => {
      if (opensElsewhere(event)) return;
      const link = (event.target as Element | null)?.closest?.("a[href]");
      if (!(link instanceof HTMLAnchorElement)) return;
      const url = new URL(link.href);
      const here = window.location;
      if (!url.hash || url.origin !== here.origin || url.pathname !== here.pathname || url.hash !== here.hash) return;
      revisits += 1;
      queueMicrotask(() => window.dispatchEvent(new Event(EVENT)));
    },
    true,
  );
}

export function subscribeToUrlHash(onChange: () => void): () => void {
  wrapHistory();
  for (const type of ["hashchange", "popstate", EVENT]) window.addEventListener(type, onChange);
  return () => {
    for (const type of ["hashchange", "popstate", EVENT]) window.removeEventListener(type, onChange);
  };
}

/**
 * `"<visit>:<hash>"` — the hash, plus a counter that moves when a link to it
 * is clicked again, so a subscriber can act on the repeat too. Split with
 * `hashOfVisit`.
 */
export function getHashVisit(): string {
  return `${revisits}:${window.location.hash}`;
}

export function getServerHashVisit(): string {
  return "0:";
}

export function hashOfVisit(visit: string): string {
  return visit.slice(visit.indexOf(":") + 1);
}
