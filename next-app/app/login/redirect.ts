/**
 * Where a sign-in on any `/login/*` page lands. Shared by the password form
 * and the code form (OSO-866), which carry `?redirect=` between them.
 */

/** `?redirect=…` for a link to a sibling login page, or nothing. */
export function redirectQuery(redirect: string | null): string {
  return redirect ? `?redirect=${encodeURIComponent(redirect)}` : "";
}

const BASE = "https://theta.invalid";

/**
 * Only a same-site path may be a redirect target, and anything else goes to
 * the feed. RESOLVED, NOT PATTERN-MATCHED: the browser's URL parser drops
 * tabs and newlines and reads `\` as `/`, so a string check on the raw value
 * (`/^\/[^/]/`, as this was) lets `/\host` or `/<tab>/host` through as a
 * protocol-relative URL. Parsing it the way the router will, and keeping it
 * only if it stayed on our origin, answers the question the regex guessed at.
 */
export function safeRedirect(redirect: string | null): string {
  if (!redirect?.startsWith("/")) return "/feed";
  try {
    const url = new URL(redirect, BASE);
    const path = url.pathname + url.search + url.hash;
    // `/.//host` resolves to `//host`: same origin here, another site in a browser.
    return url.origin === BASE && !path.startsWith("//") ? path : "/feed";
  } catch {
    return "/feed";
  }
}
