import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { resetConfig } from "../src/config.ts";
import { isInteropEnabled } from "../src/modules/interop/flag.ts";
import {
  SIGNATURE_TOLERANCE_SECONDS,
  makeCloudEvent,
  signPayload,
  verifySignature,
} from "../src/modules/interop/signature.ts";
import {
  decryptSecret,
  encryptSecret,
  hashClientSecret,
  verifyClientSecret,
} from "../src/modules/interop/secrets.ts";

/**
 * Signed events between Theta and connected systems (dn-demo docs/contracts.md
 * §1). The vectors are copied verbatim from the dn-demo repo's
 * `docs/contracts.vectors.json`, which its own `packages/interop` is tested
 * against too — so the two implementations agree byte for byte.
 */
const vectors = JSON.parse(
  readFileSync(new URL("./fixtures/interop-vectors.json", import.meta.url), "utf8"),
) as {
  vectors: {
    secret: string;
    t: number;
    body: string;
    header: string;
    valid_at_now: number;
    expect: "valid" | "bad_signature" | "expired";
  }[];
};

describe("interop signature: the shared test vectors", () => {
  for (const [i, v] of vectors.vectors.entries()) {
    it(`vector ${i + 1} is ${v.expect}`, () => {
      const result = verifySignature(v.secret, v.body, v.header, v.valid_at_now);
      if (v.expect === "valid") expect(result).toEqual({ ok: true });
      else expect(result).toEqual({ ok: false, reason: v.expect });
    });
  }

  it("signs vector 1 to exactly its header", () => {
    const v = vectors.vectors[0]!;
    expect(signPayload(v.secret, v.body, v.t)).toBe(v.header);
  });
});

describe("interop signature: verification", () => {
  const secret = "s3cret";
  const body = '{"hello":"wørld"}';
  const t = 1_800_000_000;

  it("round-trips", () => {
    expect(verifySignature(secret, body, signPayload(secret, body, t), t)).toEqual({ ok: true });
  });

  it("accepts the edge of the tolerance window and refuses one second past it", () => {
    const header = signPayload(secret, body, t);
    expect(verifySignature(secret, body, header, t + SIGNATURE_TOLERANCE_SECONDS).ok).toBe(true);
    expect(verifySignature(secret, body, header, t - SIGNATURE_TOLERANCE_SECONDS).ok).toBe(true);
    expect(verifySignature(secret, body, header, t + SIGNATURE_TOLERANCE_SECONDS + 1)).toEqual({
      ok: false,
      reason: "expired",
    });
    expect(verifySignature(secret, body, header, t - SIGNATURE_TOLERANCE_SECONDS - 1)).toEqual({
      ok: false,
      reason: "expired",
    });
  });

  it("refuses a different secret", () => {
    expect(verifySignature("other", body, signPayload(secret, body, t), t)).toEqual({
      ok: false,
      reason: "bad_signature",
    });
  });

  it("answers a missing header as missing", () => {
    expect(verifySignature(secret, body, undefined, t)).toEqual({ ok: false, reason: "missing" });
    expect(verifySignature(secret, body, "", t)).toEqual({ ok: false, reason: "missing" });
  });

  it.each([
    "garbage",
    "t=abc,v1=" + "0".repeat(64),
    "t=1800000000",
    "t=1800000000,v1=xyz",
    "t=1800000000,v1=" + "0".repeat(63),
    "t=1800000000,v1=" + "A".repeat(64),
  ])("answers %j as malformed rather than throwing", (header) => {
    expect(verifySignature(secret, body, header, t)).toEqual({ ok: false, reason: "malformed" });
  });

  it("verifies the raw bytes, so re-serialised JSON does not pass", () => {
    const header = signPayload(secret, body, t);
    const reserialised = JSON.stringify(JSON.parse(body), null, 1);
    expect(verifySignature(secret, reserialised, header, t)).toEqual({
      ok: false,
      reason: "bad_signature",
    });
  });
});

describe("makeCloudEvent", () => {
  it("builds a CloudEvents 1.0 envelope sourced at FRONTEND_URL", () => {
    const event = makeCloudEvent({
      type: "dk.theta.post.commented",
      subject: "123",
      data: { postId: "1" },
    });
    expect(event).toEqual({
      specversion: "1.0",
      id: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/),
      source: "https://app.theta.dk",
      type: "dk.theta.post.commented",
      time: expect.any(String),
      datacontenttype: "application/json",
      subject: "123",
      data: { postId: "1" },
    });
    expect(new Date(event.time).toISOString()).toBe(event.time);
  });

  it("omits subject when none is given, and every id is new", () => {
    const a = makeCloudEvent({ type: "x", data: {} });
    const b = makeCloudEvent({ type: "x", data: {} });
    expect("subject" in a).toBe(false);
    expect(a.id).not.toBe(b.id);
  });
});

describe("isInteropEnabled", () => {
  const original = process.env.THETA_INTEROP;
  afterEach(() => {
    if (original === undefined) delete process.env.THETA_INTEROP;
    else process.env.THETA_INTEROP = original;
    resetConfig();
  });

  it.each([
    [undefined, false],
    ["0", false],
    ["1", true],
  ])("THETA_INTEROP=%s -> %s", (value, expected) => {
    if (value === undefined) delete process.env.THETA_INTEROP;
    else process.env.THETA_INTEROP = value;
    resetConfig();
    expect(isInteropEnabled()).toBe(expected);
  });
});

describe("interop secrets at rest", () => {
  it("encrypts with a fresh IV under a key id, and decrypts", () => {
    const a = encryptSecret("webhook-secret-æøå");
    const b = encryptSecret("webhook-secret-æøå");
    expect(a).toMatch(/^k1\./);
    expect(a).not.toBe(b);
    expect(a).not.toContain("webhook-secret");
    expect(decryptSecret(a)).toBe("webhook-secret-æøå");
    expect(decryptSecret(b)).toBe("webhook-secret-æøå");
  });

  it("refuses a tampered ciphertext", () => {
    const enc = encryptSecret("abc");
    const [kid, rest] = enc.split(".") as [string, string];
    const bytes = Buffer.from(rest, "base64url");
    bytes[bytes.length - 1]! ^= 1;
    expect(() => decryptSecret(`${kid}.${bytes.toString("base64url")}`)).toThrow();
    expect(() => decryptSecret("k9.AAAA")).toThrow();
    expect(() => decryptSecret("nonsense")).toThrow();
  });

  it("hashes a client secret deterministically and verifies only the right one", () => {
    const hash = hashClientSecret("client-secret-1");
    expect(hash).toBe(hashClientSecret("client-secret-1"));
    expect(hash).not.toContain("client-secret-1");
    const app = { clientSecretHash: hash };
    expect(verifyClientSecret(app, "client-secret-1")).toBe(true);
    expect(verifyClientSecret(app, "client-secret-2")).toBe(false);
    expect(verifyClientSecret(app, "")).toBe(false);
    expect(verifyClientSecret({ clientSecretHash: "garbage" }, "client-secret-1")).toBe(false);
  });
});
