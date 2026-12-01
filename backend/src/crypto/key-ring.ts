/**
 * THE MASTER KEY RING — parsing only, and deliberately free of `config()` so
 * `config.ts` can import it without a cycle. What the keys are FOR lives in
 * ./keys.ts; the design is theta-internal/plans/superpowers/specs/2026-09-24-new-cluster-
 * encryption-design.md, Part 4.
 *
 * `THETA_MASTER_KEYS` is `k1:<base64 32 bytes>[,k2:<…>…]`. Errors name the key
 * id or the entry's position, never the value: this string is the root of
 * every token and signature the app issues, and a boot error ends up in logs.
 */

export const KEY_ID_PATTERN = /^k[0-9]+$/;

/** A fixed, obviously-fake ring so a fresh checkout boots. Refused in production. */
export const DEV_MASTER_KEYS = `k1:${Buffer.from("dev-insecure-master-key-00000000").toString("base64")}`;

export function parseMasterKeys(raw: string): ReadonlyMap<string, Buffer> {
  const ring = new Map<string, Buffer>();
  const entries = raw.split(",").map((s) => s.trim()).filter((s) => s !== "");
  entries.forEach((entry, index) => {
    const colon = entry.indexOf(":");
    const kid = colon > 0 ? entry.slice(0, colon) : "";
    if (!KEY_ID_PATTERN.test(kid)) {
      throw new Error(`THETA_MASTER_KEYS: entry ${index + 1} is not "kid:base64" with kid like k1`);
    }
    if (ring.has(kid)) throw new Error(`THETA_MASTER_KEYS: ${kid} appears twice`);
    const key = Buffer.from(entry.slice(colon + 1), "base64");
    if (key.length !== 32) {
      throw new Error(`THETA_MASTER_KEYS: ${kid} must be 32 bytes of base64 (got ${key.length})`);
    }
    ring.set(kid, key);
  });
  if (ring.size === 0) throw new Error("THETA_MASTER_KEYS is empty");
  return ring;
}
