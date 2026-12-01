import { randomBytes, timingSafeEqual } from "node:crypto";
import { activeKeyId, isKnownKeyId, mac, splitKeyId } from "../crypto/keys.ts";

/**
 * Opaque bearer tokens: session cookies, invite tokens, email tokens. One rule
 * for all of them — THE RAW TOKEN NEVER REACHES THE DATABASE.
 *
 * A token is `<kid>.<secret>`: the key id of the ring key it was minted under
 * (src/crypto/keys.ts), then 32 random bytes. The row stores
 * `<kid>.HMAC(purposeKey("token-hash", kid), token)`, so a database leak does
 * not hand over live sessions, and a lookup is still ONE hash — the kid comes
 * from the token, not from trying every key. HMAC rather than argon2 on
 * purpose: the input is already 256 bits of entropy and this runs on every
 * request.
 */

/** `<active kid>.<32 random bytes, base64url>`. Cookie- and URL-safe. */
export function mintToken(): string {
  return `${activeKeyId()}.${randomBytes(32).toString("base64url")}`;
}

/**
 * What gets stored, and what a lookup matches on. A token without a key id in
 * the ring — a pre-cutover cookie, a key that has been retired, a guess — gets
 * a RANDOM value that no row holds, so it is "not found" through the same code
 * path as any other wrong token, never a throw.
 */
export function hashToken(token: string): string {
  const split = splitKeyId(token);
  if (!split || !isKnownKeyId(split.kid)) {
    return `unmatchable.${randomBytes(16).toString("hex")}`;
  }
  return `${split.kid}.${mac("token-hash", split.kid, token).toString("hex")}`;
}

/**
 * A login code (OSO-866) is six digits, not a token: it carries no key id, so
 * `hashToken` would answer `unmatchable` for it. It is stored as
 * `<active kid>.HMAC(purposeKey("login-code", kid), code)` and checked with the
 * kid in the STORED value, so a code mailed just before a key is activated
 * still works after. Keyed, because a bare hash of 10^6 codes is a lookup
 * table.
 */
export function hashLoginCode(code: string, kid: string = activeKeyId()): string {
  return `${kid}.${mac("login-code", kid, code).toString("hex")}`;
}

export function loginCodeMatches(code: string, stored: string): boolean {
  const split = splitKeyId(stored);
  if (!split || !isKnownKeyId(split.kid)) return false;
  return safeEqual(hashLoginCode(code, split.kid), stored);
}

/** Constant-time string compare for anything an attacker can probe. */
export function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}
