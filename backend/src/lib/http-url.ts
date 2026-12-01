/**
 * A link somebody typed, as an http(s) address to store, or `null` when it is
 * not one. "Link til sted" on an event and the links on a profile (OSO-1290)
 * both save through this.
 *
 * People type a bare host ("albumklubben.dk") as often as a URL, and a bare
 * host in an `href` is a path on Theta itself
 * (stage.theta.dk/begivenheder/albumklubben.dk). So it gets `https://` and is
 * stored as `URL` spells it (a maps search's spaces encoded). Refused: any
 * scheme but http(s) (`javascript:`, `data:`, `mailto:`) and an e-mail
 * address, which `https://` would make a login name for the host.
 * `host:8080` is a port, not a scheme. The web and the app read links with the
 * same rule: next-app/lib/locationHref.ts.
 */
export function httpUrl(url: string): string | null {
  const withScheme = /^[a-z][a-z0-9+.-]*:(?!\d)/i.test(url) ? url : `https://${url}`;
  if (!/^https?:\/\//i.test(withScheme)) return null;
  try {
    const parsed = new URL(withScheme);
    return parsed.username || parsed.password ? null : parsed.href;
  } catch {
    return null;
  }
}
