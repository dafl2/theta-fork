/**
 * "Link til sted" as an address to open, or `null` for none. The event page,
 * the sign-up page and the app (mobile/src/events/EventScreen.tsx) read it
 * through this; the server applies the same rule when it saves one
 * (`locationUrlField`, backend/src/schemas/events.ts), so this is what reads a
 * link saved before it did.
 *
 * A bare host ("albumklubben.dk") gets `https://`: as typed, an `href` made it
 * a path on Theta. `host:8080` is a port, not a scheme. Anything that is not
 * http(s) is no link, and neither is an e-mail address, which `https://` would
 * turn into a login name for the host. `URL` encodes what the browser would
 * have (spaces in a maps search).
 */
export function locationHref(raw: string | null | undefined): string | null {
  const url = raw?.trim();
  if (!url) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:(?!\d)/i.test(url) ? url : `https://${url}`;
  if (!/^https?:\/\//i.test(withScheme)) return null;
  try {
    const parsed = new URL(withScheme);
    return parsed.username || parsed.password ? null : parsed.href;
  } catch {
    return null;
  }
}
