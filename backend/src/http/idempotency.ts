import { createHash } from "node:crypto";
import type { FastifyRequest } from "fastify";
import type { DataContext } from "../data/context.ts";
import { idempotencyRepo } from "../data/index.ts";
import { openStoredResponse, sealStoredResponse } from "../modules/dms/sealed.ts";
import { Problem } from "./problems.ts";
import { t } from "../lib/i18n.ts";
import httpMessages from "../messages/http.ts";

/**
 * `Idempotency-Key` — spec §1.8 / D13.
 *
 * REQUIRED on the creating POSTs D13 lists. The header is read here, the claim
 * is taken inside the caller's transaction, and a replay returns the stored
 * resource rather than creating a second one.
 *
 * Required rather than optional-with-a-default, because a key the server
 * invents is a key the client cannot repeat, which is the entire mechanism.
 * `@theta/api-client` generates one on every POST automatically (its
 * `onRequest` middleware), so no consumer of the contract has to think about
 * it; a caller driving the API by hand gets a 400 that names the header.
 *
 * Not validated as a UUID: `crypto.randomUUID()` is what both consumers send
 * and what the spec writes, but the property the server needs is only "unique
 * per user per act", and refusing a caller's ULID or nanoid would be a rule
 * with no failure behind it. The length bound is there so the key is an index
 * entry rather than a payload.
 */

const HEADER = "idempotency-key";

/**
 * THE LENGTH RULE, EXPORTED BECAUSE IT HAS A SECOND ENFORCER.
 *
 * `requireIdempotencyKey` below is for D13's creating POSTs, which REQUIRE the
 * header. `POST /me/push-subscriptions` accepts it without requiring it (§1.8
 * — the operation is a singleton at a fixed address and idempotent by
 * construction) and so cannot call this function, but it must apply the SAME
 * bounds. Re-hardcoding `8` and `255` there made the rule two rules: tighten
 * `MIN_LENGTH` here to widen the key space and five routes start answering
 * `400` for a key the sixth still accepts and stores a replay under.
 */
export const IDEMPOTENCY_KEY_MIN_LENGTH = 8;
export const IDEMPOTENCY_KEY_MAX_LENGTH = 255;

const MIN_LENGTH = IDEMPOTENCY_KEY_MIN_LENGTH;
const MAX_LENGTH = IDEMPOTENCY_KEY_MAX_LENGTH;

/** The header, or a `400` that says which header is missing. */
export function requireIdempotencyKey(request: FastifyRequest): string {
  const raw = request.headers[HEADER];
  const key = (Array.isArray(raw) ? raw[0] : raw)?.trim() ?? "";

  if (key.length === 0) {
    throw new Problem("badRequest", {
      message: t(httpMessages).idempotencyKeyMissing,
    });
  }
  if (key.length < MIN_LENGTH || key.length > MAX_LENGTH) {
    throw new Problem("badRequest", {
      message: t(httpMessages).idempotencyKeyLength(MIN_LENGTH, MAX_LENGTH),
    });
  }
  return key;
}

/**
 * `Idempotency-Key`, ACCEPTED and not required (§1.8): `null` when absent,
 * otherwise the same bounds as `requireIdempotencyKey`. A caller that DOES
 * send one gets the full mechanism, because a header the server accepts and
 * ignores is worse than one it refuses.
 */
export function optionalIdempotencyKey(request: FastifyRequest): string | null {
  const raw = request.headers[HEADER];
  const key = (Array.isArray(raw) ? raw[0] : raw)?.trim() ?? "";
  return key === "" ? null : requireIdempotencyKey(request);
}

/**
 * What the key is bound to, so that reusing it for a different act is a `409`
 * rather than the wrong resource (D13).
 *
 * The METHOD and PATH are in the hash as well as the body: without them, one
 * key could create a post in one group and then replay as "already done" for a
 * post in another.
 */
export function requestFingerprint(
  request: FastifyRequest,
  /**
   * WHAT TO HASH INSTEAD OF THE PARSED BODY.
   *
   * `request.body` is `undefined` for a multipart upload — the parts are a
   * stream the route consumes itself — so `JSON.stringify` yields the literal
   * `"undefined"` for EVERY upload. Two different files under one
   * `Idempotency-Key` would then hash identically, and D13's "same key,
   * different body is a 409" would instead replay the first file's response
   * for the second file. The upload route passes the content hash it has
   * already computed.
   *
   * Any route whose payload is not JSON must pass something here. A route
   * that forgets gets the `"undefined"` collision, which is why this is a
   * parameter rather than a lookup: the call site is where the knowledge is.
   */
  bodyOverride?: string,
): string {
  return createHash("sha256")
    .update(request.method)
    .update("\n")
    .update(request.url.split("?")[0] ?? "")
    .update("\n")
    .update(bodyOverride ?? JSON.stringify(request.body ?? null))
    .digest("hex");
}

/** The stored answer to a request that already ran under this key. */
export interface Replay<T> {
  status: number;
  body: T;
  location: string | null;
}

/**
 * Run `work` at most once per `(viewer, key)`.
 *
 * Returns `{replay: true, …}` when the key has already been used for this
 * exact request, and `{replay: false, …}` when this call did the work. Both
 * carry the resource, so the route serializes one thing either way.
 *
 * MUST be called with the DataContext of the transaction that does the work.
 * A claim taken in one transaction and a write done in another protects
 * nothing — the same warning `lockActor` carries, for the same reason.
 */
export async function once<T>(
  ctx: DataContext,
  input: {
    userId: number;
    key: string;
    requestHash: string;
    status: number;
    location?: (result: T) => string;
    /**
     * A DM ROUTE'S ANSWER IS DM TEXT, and it sits in `idempotency_keys.body`
     * for 24 hours. This names the conversation whose key seals it (DM
     * encryption); the replay below opens it again.
     */
    sealUnder?: (result: T) => number;
  },
  work: () => Promise<T>,
): Promise<{ replay: boolean; result: T; location: string | null }> {
  const existing = await idempotencyRepo.claim(ctx, input);

  if (existing) {
    if (existing.requestHash !== input.requestHash) {
      throw new Problem("idempotencyKeyReused");
    }
    if (existing.status == null) {
      // The claim is committed with no answer recorded against it. That is
      // only reachable if a previous request committed its claim and then
      // failed to record — a bug, not a user's retry — so it is refused
      // loudly rather than silently re-run under a key that is spoken for.
      throw new Problem("idempotencyKeyReused");
    }
    return {
      replay: true,
      // A sealed body (`{enc, c}`) is opened; any other passes through.
      result: (await openStoredResponse(ctx, existing.body, { userId: input.userId, key: input.key })) as T,
      location: existing.location,
    };
  }

  const result = await work();
  const location = input.location ? input.location(result) : null;
  await idempotencyRepo.record(ctx, {
    userId: input.userId,
    key: input.key,
    status: input.status,
    body: input.sealUnder
      ? await sealStoredResponse(
          ctx,
          { userId: input.userId, key: input.key, conversationId: input.sealUnder(result) },
          result,
        )
      : result,
    location,
  });

  return { replay: false, result, location };
}

/**
 * THE SAME RULE WHEN THE WORK IS NOT A DATABASE WRITE — `beginOnce` /
 * `finishOnce`.
 *
 * `once()` above claims, works and records in ONE transaction, and every word
 * of drizzle/0014's argument depends on that. It is the right shape whenever
 * the work is rows in this database.
 *
 * IT IS THE WRONG SHAPE WHEN THE WORK IS AN OUTBOUND CALL. Wrapping an
 * `issueCreate` plus one 30-second `uploadFile` per attachment in `once()`
 * leaves a pooled connection `idle in transaction` for the duration; ten such
 * requests exhaust `DATABASE_POOL_MAX` and every other request on the service
 * blocks on connection acquisition. That is not a trade against a guarantee,
 * because the guarantee the long hold was bought for — "two taps create one
 * issue" — was never delivered by the key anyway: `once()` serialises requests
 * that SHARE a key, and `@theta/api-client` mints a fresh key on every POST, so
 * a double-click is two keys and two issues.
 *
 * So the claim and the answer are split across two SHORT transactions with the
 * network in between, and the caller supplies the actual invariant separately —
 * for `POST /admin/feedbacks/{id}/linear-issue`, the row claim in
 * drizzle/0022. What survives here is the part `Idempotency-Key` is genuinely
 * for: a repeat of the SAME request gets the SAME answer without doing the work
 * twice.
 *
 * WHAT THE SPLIT COSTS, STATED RATHER THAN GLOSSED:
 *
 *   * A claim is committed while the work is still running, so a SECOND
 *     request under the same key finds a claim with no answer. The
 *     one-transaction form cannot see that state and treats it as a bug;
 *     here it is ordinary, so it is reported as `inFlight` and the caller
 *     decides (the linear-issue route answers `409 linearIssueInFlight`,
 *     which is retryable — and it is the same answer that route gives the
 *     loser of a two-key race, so one condition has one answer).
 *
 *   * A failure after the claim commits must CALL `forgetOnce`, or the key
 *     is burned for the retention window. Every failure path of a caller
 *     using these has to end in `forgetOnce` or `finishOnce`; a process that
 *     dies in between leaves the key claimed and unanswered, and the retry
 *     is a `409` rather than a second outbound call — which is the safe
 *     direction to fail in.
 */

export type OnceClaim<T> =
  /** This request owns the work. It must end in `finishOnce` or `forgetOnce`. */
  | { state: "claimed" }
  /** The same request already ran under this key; answer with this. */
  | { state: "replay"; result: T; location: string | null }
  /** A claim is held and has no answer yet: it is running, or it died. */
  | { state: "inFlight" };

/**
 * Take the claim, or report what is already there.
 *
 * MUST be called inside a transaction that commits BEFORE the outbound work
 * starts — that is what makes the claim visible to the concurrent request
 * this is protecting against. A reused key with a different fingerprint is a
 * `409 idempotencyKeyReused` here, BEFORE the work, which is where D13 wants
 * it: a key pointed at a different feedback must not create an issue and then
 * refuse.
 */
export async function beginOnce<T>(
  ctx: DataContext,
  input: { userId: number; key: string; requestHash: string },
): Promise<OnceClaim<T>> {
  const existing = await idempotencyRepo.claim(ctx, input);
  if (!existing) return { state: "claimed" };

  if (existing.requestHash !== input.requestHash) {
    throw new Problem("idempotencyKeyReused");
  }
  if (existing.status == null) return { state: "inFlight" };

  return {
    state: "replay",
    result: existing.body as T,
    location: existing.location,
  };
}

/** Record the answer against a claim an EARLIER transaction took. */
export async function finishOnce(
  ctx: DataContext,
  input: {
    userId: number;
    key: string;
    status: number;
    body: unknown;
    location?: string | null;
  },
): Promise<void> {
  await idempotencyRepo.record(ctx, {
    userId: input.userId,
    key: input.key,
    status: input.status,
    body: input.body,
    location: input.location ?? null,
  });
}

/**
 * Give the key back after a failure, so the caller's retry is a first
 * attempt. Never removes a claim that already carries an answer.
 */
export async function forgetOnce(
  ctx: DataContext,
  input: { userId: number; key: string },
): Promise<void> {
  await idempotencyRepo.forget(ctx, input);
}
