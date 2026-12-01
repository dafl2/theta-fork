/**
 * Where a link in a post goes. Pure (no React Native), so
 * scripts/check-links.cjs can run it under plain node.
 *
 * A link is IN-APP only when, resolved against the instance, it lands on the
 * instance's own origin AND its path starts with exactly one "/". The string
 * is never trusted as written: a URL parser drops tabs and newlines and reads
 * "\" as "/", so "/\t/evil.com", "/\\evil.com" and "//evil.com" all resolve
 * to a foreign host, and "https://<instance>//evil.com" has the path
 * "//evil.com", which the screen would load as a protocol-relative URL. Any of
 * those handed to `onOpenPath` would put a foreign site inside the app's
 * trusted web screen.
 */
export function ownPath(href: string, base: string): string | null {
  // Refused before parsing, so the verdict never depends on which URL parser
  // runs it: node's in scripts/check-links.cjs, or the app's polyfill.
  if (/[\u0000-\u001f\u007f\\]/.test(href)) return null;
  let u: URL;
  try {
    u = new URL(href, base);
  } catch {
    return null;
  }
  if (u.origin !== new URL(base).origin || !/^\/(?![/\\])/.test(u.pathname)) return null;
  return u.pathname + u.search + u.hash;
}

/** An href as an absolute http(s) URL for the external browser, or null. */
export function externalUrl(href: string, base: string): string | null {
  try {
    const u = new URL(href, base);
    return u.protocol === "http:" || u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
}
