import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { DmOpenError } from "./errors.ts";

/**
 * ONE DM FIELD, SEALED — pure, no I/O (DM spec §1).
 *
 *   dm1.<base64url(nonce ‖ ciphertext ‖ tag)>
 *
 * AES-256-GCM with a random 96-bit nonce per seal: the same words sealed
 * twice are two different values, so nothing about equality leaks. The AAD
 * names the row, the field and the conversation (`messages:4711:body_raw:c=12`)
 * and is authenticated with the text, so a value copied into another row,
 * field or conversation fails to open instead of being shown in the wrong
 * place.
 *
 * `dm1.` is the version. A second format gets `dm2.` and both are read until
 * a backfill has moved everything.
 */
export const FIELD_PREFIX = "dm1.";
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;

const BASE64URL = /^[A-Za-z0-9_-]*$/;
/** Base64url characters, unpadded, that decode to at least a nonce and a tag. */
const MIN_SEALED_CHARS = Math.ceil(((NONCE_BYTES + TAG_BYTES) * 4) / 3);

/**
 * STRUCTURAL, NOT A PREFIX TEST: `dm1.` followed by unpadded base64url long
 * enough to hold a nonce and a tag — the only shape `sealField` writes. A
 * member's own words that merely START with `dm1.` (a name "dm1.x", a body
 * "dm1.foo", written as plaintext before the backfill) fail it, and so were
 * sealed by the backfill.
 *
 * THE RESIDUAL EDGE: plaintext that is itself `dm1.` plus 38 or more
 * base64url characters and nothing else is taken for ciphertext — it opens
 * to the placeholder and the backfill leaves it alone. The SQL plaintext
 * count and Release B's CHECKs test the prefix only (decoding base64 in a
 * CHECK is not worth its cost), so they cannot see either case; the
 * backfill's per-value decision here is what seals the short ones.
 */
export function isSealed(value: string): boolean {
  if (!value.startsWith(FIELD_PREFIX)) return false;
  const body = value.slice(FIELD_PREFIX.length);
  // A length of 4n+1 is never valid base64.
  return body.length >= MIN_SEALED_CHARS && body.length % 4 !== 1 && BASE64URL.test(body);
}

export function sealField(key: Buffer, aad: string, text: string): string {
  if (key.length !== KEY_BYTES) throw new Error("sealField: the key must be 32 bytes");
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, nonce, { authTagLength: TAG_BYTES });
  cipher.setAAD(Buffer.from(aad, "utf8"));
  const ciphertext = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  return FIELD_PREFIX + Buffer.concat([nonce, ciphertext, cipher.getAuthTag()]).toString("base64url");
}

export function openField(key: Buffer, aad: string, value: string): string {
  if (!isSealed(value)) throw new DmOpenError("format");
  const raw = Buffer.from(value.slice(FIELD_PREFIX.length), "base64url");
  if (raw.length < NONCE_BYTES + TAG_BYTES) throw new DmOpenError("format");
  if (key.length !== KEY_BYTES) throw new DmOpenError("auth");
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, raw.subarray(0, NONCE_BYTES), {
      authTagLength: TAG_BYTES,
    });
    decipher.setAAD(Buffer.from(aad, "utf8"));
    decipher.setAuthTag(raw.subarray(raw.length - TAG_BYTES));
    return Buffer.concat([
      decipher.update(raw.subarray(NONCE_BYTES, raw.length - TAG_BYTES)),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    throw new DmOpenError("auth");
  }
}
