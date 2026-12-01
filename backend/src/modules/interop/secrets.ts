import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import {
  activeKeyId,
  isKnownKeyId,
  purposeKey,
  signWithKeyId,
  splitKeyId,
  verifyWithKeyId,
} from "../../crypto/keys.ts";

/**
 * INTEROP SECRETS AT REST.
 *
 * Two kinds, and they are stored differently because they are used
 * differently:
 *
 *  - Secrets Theta must SEND (a verification provider's OIDC client secret,
 *    the HMAC secret it signs a connected app's webhooks with, the one it
 *    verifies a provider's webhooks with) have to come back out. They are
 *    AES-256-GCM under a key derived from the master ring for this purpose
 *    alone (`interop-secret-enc`, src/crypto/keys.ts) and stored as
 *    `<kid>.<base64url(iv ‖ tag ‖ ciphertext)>`. The key id makes rotation the
 *    ring's ordinary two-deploy affair: old rows decrypt under the kid they
 *    name, new ones are written under the active one.
 *
 *  - A connected app's OIDC client secret is only ever CHECKED, so only a
 *    verifier is stored: `signWithKeyId("interop-client-secret", secret)`.
 *    HMAC rather than argon2 because the secret is machine-generated with full
 *    entropy (there is nothing to brute-force a slow hash against) and because
 *    the OIDC provider needs a synchronous yes/no.
 *
 * The key ring offers MACs only, which is why the cipher lives here.
 */

const IV_BYTES = 12;
const TAG_BYTES = 16;

export function encryptSecret(plaintext: string): string {
  const kid = activeKeyId();
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", purposeKey("interop-secret-enc", kid), iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return `${kid}.${Buffer.concat([iv, cipher.getAuthTag(), ciphertext]).toString("base64url")}`;
}

/** Throws on anything that is not a value `encryptSecret` made under a known key. */
export function decryptSecret(stored: string): string {
  const split = splitKeyId(stored);
  if (!split || !isKnownKeyId(split.kid)) throw new Error("interop secret: unknown key id");
  const bytes = Buffer.from(split.rest, "base64url");
  if (bytes.length < IV_BYTES + TAG_BYTES) throw new Error("interop secret: truncated");
  const decipher = createDecipheriv(
    "aes-256-gcm",
    purposeKey("interop-secret-enc", split.kid),
    bytes.subarray(0, IV_BYTES),
  );
  decipher.setAuthTag(bytes.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
  return Buffer.concat([
    decipher.update(bytes.subarray(IV_BYTES + TAG_BYTES)),
    decipher.final(),
  ]).toString("utf8");
}

/** The stored verifier for a connected app's client secret (`client_secret_hash`). */
export function hashClientSecret(secret: string): string {
  return signWithKeyId("interop-client-secret", secret);
}

/** Constant-time; `false` for an empty secret or a verifier under an unknown key. */
export function verifyClientSecret(app: { clientSecretHash: string }, presented: string): boolean {
  if (presented === "") return false;
  return verifyWithKeyId("interop-client-secret", presented, app.clientSecretHash);
}
