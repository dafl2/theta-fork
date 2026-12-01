import { afterEach, describe, expect, it } from "vitest";
import { resetConfig } from "../src/config.ts";
import {
  bunnyMediaUrl,
  MEDIA_URL_PATTERN,
  mediaUrlV1Variant,
  RENDITIONS,
  variantForRendition,
  verifyBunnySignature,
  verifyMediaSignature,
} from "../src/modules/media/sign-url.ts";
import {
  proxiedImageUrl,
  verifyImageSignature,
} from "../src/modules/link-previews/image-proxy.ts";

const K1 = `k1:${Buffer.alloc(32, 0x5a).toString("base64")}`;
const K2 = `k2:${Buffer.alloc(32, 0x5b).toString("base64")}`;
function useRing(keys: string, active: string): void {
  process.env.THETA_MASTER_KEYS = keys;
  process.env.THETA_ACTIVE_KEY_ID = active;
  resetConfig();
}
afterEach(() => useRing(K1, "k1"));

function parts(url: string): { exp: number; sig: string } {
  const q = new URL(url, "https://x.test").searchParams;
  return { exp: Number(q.get("exp")), sig: q.get("sig")! };
}

const variant = variantForRendition(RENDITIONS[0]);

describe("media URLs", () => {
  it("sign with the active key id and survive a rotation until the key retires", () => {
    const { exp, sig } = parts(mediaUrlV1Variant(7, variant, false));
    expect(sig).toMatch(/^k1\.[A-Za-z0-9_-]{43}$/);
    expect(verifyMediaSignature(7, variant, exp, sig)).toBe(true);
    useRing(`${K1},${K2}`, "k2");
    expect(verifyMediaSignature(7, variant, exp, sig)).toBe(true);
    useRing(K2, "k2");
    expect(verifyMediaSignature(7, variant, exp, sig)).toBe(false);
  });

  it("refuses a signature without a key id, and one made for another purpose", () => {
    const { exp, sig } = parts(mediaUrlV1Variant(7, variant, false));
    expect(verifyMediaSignature(7, variant, exp, sig.slice(3))).toBe(false);
    expect(verifyBunnySignature(7, "hls", exp, sig)).toBe(false);
  });

  it("is still found by MEDIA_URL_PATTERN with the dotted signature", () => {
    const url = mediaUrlV1Variant(7, variant, false);
    const match = [...`"${url}"`.matchAll(MEDIA_URL_PATTERN)][0]!;
    expect(match[4]).toBe(parts(url).sig);
  });
});

describe("bunny and link-preview URLs", () => {
  it("round-trip under their own purposes", () => {
    const b = parts(bunnyMediaUrl(9, "hls", false));
    expect(verifyBunnySignature(9, "hls", b.exp, b.sig)).toBe(true);

    const remote = "https://example.test/og.jpg";
    const p = parts(proxiedImageUrl(remote)!);
    expect(p.sig.startsWith("k1.")).toBe(true);
    expect(verifyImageSignature(remote, p.exp, p.sig)).toBe(true);
    expect(verifyImageSignature(remote, p.exp, b.sig)).toBe(false);
  });
});
