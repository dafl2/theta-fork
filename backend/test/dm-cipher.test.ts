import { afterEach, describe, expect, it } from "vitest";
import { FIELD_PREFIX, isSealed, openField, sealField } from "../src/crypto/dm/cipher.ts";
import { DmOpenError } from "../src/crypto/dm/errors.ts";
import { dmMetrics, renderDmMetrics, resetDmMetrics } from "../src/crypto/dm/metrics.ts";

/**
 * THE FIELD FORMAT — DM spec §1: `dm1.<base64url(nonce ‖ ciphertext ‖ tag)>`,
 * AES-256-GCM, a random 96-bit nonce per seal, and an AAD that names the
 * row, the field and the conversation, so a value copied anywhere else
 * refuses to open.
 */
const KEY = Buffer.alloc(32, 1);
const OTHER_KEY = Buffer.alloc(32, 2);
const AAD = "messages:4711:body_raw:c=12";

describe("sealField / openField", () => {
  it("round-trips text, including the empty string and non-ASCII", () => {
    for (const text of ["", "Hej Bo", "Blåbærgrød 🫐 — ÆØÅ", "x".repeat(10_000)]) {
      expect(openField(KEY, AAD, sealField(KEY, AAD, text))).toBe(text);
    }
  });

  it("writes dm1.<base64url(nonce ‖ ciphertext ‖ tag)>", () => {
    const sealed = sealField(KEY, AAD, "abc");
    expect(sealed.startsWith(FIELD_PREFIX)).toBe(true);
    expect(sealed.slice(FIELD_PREFIX.length)).toMatch(/^[A-Za-z0-9_-]+$/);
    // 12-byte nonce + 3 bytes of ciphertext + 16-byte tag.
    expect(Buffer.from(sealed.slice(FIELD_PREFIX.length), "base64url")).toHaveLength(31);
    expect(isSealed(sealed)).toBe(true);
    expect(isSealed("abc")).toBe(false);
    expect(isSealed("")).toBe(false);
  });

  it("tells ciphertext from plaintext by its shape, not by the prefix alone", () => {
    const sealed = sealField(KEY, AAD, "");
    expect(isSealed(sealed)).toBe(true); // the shortest a seal can be: nonce + tag
    for (const plain of ["dm1.", "dm1.x", "dm1.foo", "dm1.AAAA", "dm1. hej med dig", `dm1.${"A".repeat(37)}`]) {
      expect(isSealed(plain), plain).toBe(false);
    }
    // Not base64url, or a length no base64 has.
    expect(isSealed(`${sealed}!`)).toBe(false);
    expect(sealed.length - FIELD_PREFIX.length).toBe(38);
    expect(isSealed(`${sealed}AAA`)).toBe(false); // 41 characters: 4n+1
  });

  it("gives a different value each time the same text is sealed", () => {
    expect(sealField(KEY, AAD, "samme tekst")).not.toBe(sealField(KEY, AAD, "samme tekst"));
  });

  it("refuses the wrong AAD — a value copied to another row, field or conversation", () => {
    const sealed = sealField(KEY, AAD, "hemmelig");
    for (const aad of [
      "messages:4712:body_raw:c=12",
      "messages:4711:body_html:c=12",
      "messages:4711:body_raw:c=13",
    ]) {
      expect(() => openField(KEY, aad, sealed)).toThrow(DmOpenError);
    }
  });

  it("refuses a tampered byte in the nonce, the ciphertext or the tag", () => {
    const raw = Buffer.from(sealField(KEY, AAD, "hemmelig").slice(4), "base64url");
    for (const at of [0, 12, raw.length - 1]) {
      const bad = Buffer.from(raw);
      bad[at] = (bad[at] ?? 0) ^ 0x01;
      expect(() => openField(KEY, AAD, `dm1.${bad.toString("base64url")}`)).toThrow(DmOpenError);
    }
  });

  it("refuses the wrong key", () => {
    expect(() => openField(OTHER_KEY, AAD, sealField(KEY, AAD, "hemmelig"))).toThrow(DmOpenError);
  });

  it("refuses what is not a sealed value, and never echoes it", () => {
    for (const value of ["hemmelig", "dm1.", "dm1.AAAA"]) {
      try {
        openField(KEY, AAD, value);
        expect.unreachable();
      } catch (e) {
        expect(e).toBeInstanceOf(DmOpenError);
        expect((e as DmOpenError).reason).toBe("format");
        expect(String(e)).not.toContain("hemmelig");
      }
    }
  });
});

describe("dmMetrics", () => {
  afterEach(() => resetDmMetrics());

  it("renders every counter, and the OpenBao gauge only once it is known", () => {
    dmMetrics.openFailures = 3;
    const before = renderDmMetrics();
    expect(before).toContain("# TYPE theta_dm_open_failures_total counter\ntheta_dm_open_failures_total 3\n");
    expect(before).toContain("theta_dm_unwraps_total 0\n");
    expect(before).not.toContain("theta_dm_openbao_up");
    dmMetrics.openbaoUp = 0;
    expect(renderDmMetrics()).toContain("# TYPE theta_dm_openbao_up gauge\ntheta_dm_openbao_up 0\n");
  });
});
