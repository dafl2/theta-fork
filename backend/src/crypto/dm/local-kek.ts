/**
 * THE LOCAL KEK — parsing only, config-free, so config.ts can import it
 * without a cycle (the same reason src/crypto/key-ring.ts exists).
 *
 * `DM_KEY_PROVIDER=local` wraps conversation keys with this 32-byte key
 * instead of OpenBao (DM spec E7): stage sets its own, dev uses the fixed
 * key below. Production refuses `local` (config.ts). A wrapped key made
 * with it has no audit trail — which is exactly why production may not.
 */
export const DEV_DM_LOCAL_KEK = Buffer.from("dev-insecure-dm-local-kek-000000", "utf8").toString("base64");

export function parseLocalKek(raw: string): Buffer {
  const key = Buffer.from(raw, "base64");
  if (key.length !== 32) {
    throw new Error(`DM_LOCAL_KEK must be 32 bytes of base64 (got ${key.length})`);
  }
  return key;
}
