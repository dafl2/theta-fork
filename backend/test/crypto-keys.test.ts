import { afterEach, describe, expect, it } from "vitest";
import { resetConfig } from "../src/config.ts";
import {
  activeKeyId,
  purposeKey,
  signWithKeyId,
  splitKeyId,
  UnknownKeyIdError,
  verifyWithKeyId,
} from "../src/crypto/keys.ts";
import { cursorFingerprint, decodeCursor, encodeCursor } from "../src/http/cursor.ts";
import { anonymousAuthorRef } from "../src/modules/content/anon-ref.ts";

const K1 = `k1:${Buffer.alloc(32, 1).toString("base64")}`;
const K2 = `k2:${Buffer.alloc(32, 2).toString("base64")}`;
const saved = {
  keys: process.env.THETA_MASTER_KEYS,
  active: process.env.THETA_ACTIVE_KEY_ID,
};

function useRing(keys: string, active: string): void {
  process.env.THETA_MASTER_KEYS = keys;
  process.env.THETA_ACTIVE_KEY_ID = active;
  resetConfig();
}

afterEach(() => {
  for (const [name, value] of [
    ["THETA_MASTER_KEYS", saved.keys],
    ["THETA_ACTIVE_KEY_ID", saved.active],
  ] as const) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  resetConfig();
});

describe("purposeKey", () => {
  it("derives a different key per purpose and per key id", () => {
    useRing(`${K1},${K2}`, "k1");
    const media = purposeKey("media-url", "k1");
    expect(media).toHaveLength(32);
    expect(media.equals(purposeKey("cursor", "k1"))).toBe(false);
    expect(media.equals(purposeKey("media-url", "k2"))).toBe(false);
  });

  it("is stable across a config reload", () => {
    useRing(K1, "k1");
    const before = purposeKey("token-hash", "k1");
    resetConfig();
    expect(purposeKey("token-hash", "k1").equals(before)).toBe(true);
  });

  it("throws UnknownKeyIdError for a key id outside the ring", () => {
    useRing(K1, "k1");
    expect(() => purposeKey("media-url", "k2")).toThrow(UnknownKeyIdError);
  });
});

describe("signWithKeyId / verifyWithKeyId", () => {
  it("prefixes the active key id", () => {
    useRing(`${K1},${K2}`, "k2");
    expect(activeKeyId()).toBe("k2");
    expect(signWithKeyId("media-url", "m")).toMatch(/^k2\.[A-Za-z0-9_-]{43}$/);
  });

  it("keeps verifying a k1 signature after k2 becomes active, until k1 leaves the ring", () => {
    useRing(K1, "k1");
    const signed = signWithKeyId("media-url", "payload");
    useRing(`${K1},${K2}`, "k2");
    expect(verifyWithKeyId("media-url", "payload", signed)).toBe(true);
    useRing(K2, "k2");
    expect(verifyWithKeyId("media-url", "payload", signed)).toBe(false);
  });

  it("refuses another purpose, another message, a tampered mac, and malformed input", () => {
    useRing(K1, "k1");
    const signed = signWithKeyId("media-url", "payload");
    expect(verifyWithKeyId("bunny-url", "payload", signed)).toBe(false);
    expect(verifyWithKeyId("media-url", "other", signed)).toBe(false);
    expect(verifyWithKeyId("media-url", "payload", `${signed.slice(0, -1)}A`)).toBe(false);
    expect(verifyWithKeyId("media-url", "payload", signed.slice(3))).toBe(false);
    expect(verifyWithKeyId("media-url", "payload", "k9.abc")).toBe(false);
    expect(verifyWithKeyId("media-url", "payload", "")).toBe(false);
  });
});

describe("splitKeyId", () => {
  it("splits at the first dot and rejects non key ids", () => {
    expect(splitKeyId("k12.abc.def")).toEqual({ kid: "k12", rest: "abc.def" });
    expect(splitKeyId("pending:abc")).toBeNull();
    expect(splitKeyId("x1.abc")).toBeNull();
    expect(splitKeyId(".abc")).toBeNull();
  });
});

describe("cursor and anon ref keys", () => {
  it("round-trips a cursor, and rotation resets it", () => {
    useRing(K1, "k1");
    const fp = cursorFingerprint("recent", 1);
    const raw = encodeCursor(fp, { unpinned: true, key: "x", id: 5 });
    expect(decodeCursor(raw, fp)).toEqual({ unpinned: true, key: "x", id: 5 });
    useRing(`${K1},${K2}`, "k2");
    expect(() => decodeCursor(raw, cursorFingerprint("recent", 1))).toThrow();
  });

  it("uses a key of its own for anon refs", () => {
    useRing(K1, "k1");
    const ref = anonymousAuthorRef(3, 4);
    expect(ref).toMatch(/^anon_[a-f0-9]{32}$/);
    useRing(`${K1},${K2}`, "k2");
    expect(anonymousAuthorRef(3, 4)).not.toBe(ref);
  });
});
