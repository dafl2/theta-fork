import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { appUrl } from "../mail/templates.ts";

/**
 * SIGNED EVENTS between Theta and the systems it is connected to: a
 * CloudEvents 1.0 body in structured mode, and
 *
 *   X-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>
 *
 * The format is the dn-demo repo's `docs/contracts.md` §1, and this file is the
 * Theta-side twin of that repo's `packages/interop`. The two are tested against
 * the same vectors (`test/fixtures/interop-vectors.json`), so neither side can
 * drift on its own. The semantics are deliberately identical, including the
 * ORDER of the checks: the MAC first, then the clock — a forged request is
 * `bad_signature` whatever its timestamp, and only a genuine-but-old one is
 * `expired`.
 *
 * The receiver must verify against the RAW body bytes (never a re-serialised
 * parse) and dedupe on the event `id`; the dedupe lives with the receiver
 * (`processed_events`), not here.
 */

/** Max clock skew between signer and verifier, either direction. */
export const SIGNATURE_TOLERANCE_SECONDS = 300;

export type VerifyResult =
  | { ok: true }
  | { ok: false; reason: "missing" | "malformed" | "bad_signature" | "expired" };

export interface CloudEvent<T = unknown> {
  specversion: "1.0";
  id: string;
  source: string;
  type: string;
  time: string;
  datacontenttype: "application/json";
  subject?: string;
  data: T;
}

function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

function hmacHex(secret: string, t: number, rawBody: string): string {
  return createHmac("sha256", secret).update(`${t}.${rawBody}`, "utf8").digest("hex");
}

/** The `X-Signature` header value for one raw body. */
export function signPayload(secret: string, rawBody: string, now: number = nowSeconds()): string {
  return `t=${now},v1=${hmacHex(secret, now, rawBody)}`;
}

/** Never throws: every shape of bad input is an `{ ok: false }` with a reason. */
export function verifySignature(
  secret: string,
  rawBody: string,
  header: string | undefined | null,
  now: number = nowSeconds(),
): VerifyResult {
  if (!header) return { ok: false, reason: "missing" };
  const parts = new Map<string, string>();
  for (const part of header.split(",")) {
    const eq = part.indexOf("=");
    if (eq > 0) parts.set(part.slice(0, eq).trim(), part.slice(eq + 1).trim());
  }
  const rawT = parts.get("t") ?? "";
  const v1 = parts.get("v1") ?? "";
  if (!/^[0-9]+$/.test(rawT) || !/^[0-9a-f]{64}$/.test(v1)) {
    return { ok: false, reason: "malformed" };
  }
  const t = Number(rawT);
  const expected = Buffer.from(hmacHex(secret, t, rawBody), "hex");
  if (!timingSafeEqual(expected, Buffer.from(v1, "hex"))) {
    return { ok: false, reason: "bad_signature" };
  }
  if (Math.abs(now - t) > SIGNATURE_TOLERANCE_SECONDS) return { ok: false, reason: "expired" };
  return { ok: true };
}

/** A new event from this instance; `source` is the instance's public origin. */
export function makeCloudEvent<T>(input: { type: string; subject?: string; data: T }): CloudEvent<T> {
  return {
    specversion: "1.0",
    id: randomUUID(),
    // FRONTEND_URL, through the one accessor allowed to read it (test/mail.test.ts).
    source: appUrl(),
    type: input.type,
    time: new Date().toISOString(),
    datacontenttype: "application/json",
    ...(input.subject ? { subject: input.subject } : {}),
    data: input.data,
  };
}
