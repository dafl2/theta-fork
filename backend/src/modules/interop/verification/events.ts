import { ANONYMOUS, interopRepo, verificationsRepo, withData } from "../../../data/index.ts";
import { decryptSecret } from "../secrets.ts";
import { verifySignature } from "../signature.ts";
import { applyVerificationRules, type RulesOutcome } from "./rules.ts";

/**
 * INBOUND PROVIDER EVENTS — `POST /hooks/verification/:slug` (contracts §1, §6)
 *
 * The provider tells Theta that what it said about a person has changed: a
 * CloudEvent whose `subject` is the person's external subject and whose
 * `data` is the full claims object (contracts §2.3). Generic over the
 * provider's event names: any type ending `.created`, `.updated` or
 * `.deleted` carries the new claims — a deletion's claims say so themselves
 * (the DN contract sends `dn_medlem: false`), and the rules read the claims,
 * not the event name. Anything else is acknowledged and ignored.
 *
 * In order:
 *   1. the provider must exist and have a webhook secret (else 404);
 *   2. the signature over the RAW body, constant time, ±300 s (else 401);
 *   3. the body must be a CloudEvent with an id and a source (else 400);
 *   4. the subject → the Theta user with a LIVE verification for it, through
 *      `app_verification_user_for_sub` (an event has no viewer, and
 *      `user_verifications` is own-rows only). No such user: recorded, 200;
 *   5. as that user, in ONE transaction: record ("verification:<slug>", id)
 *      in `processed_events` — already there is a redelivery, 200 and nothing
 *      else — then store the claims, unless they are older than the stored
 *      ones (`claims_at`; out of order: "stale"), and run the group rules.
 *
 * Recording the id in the same transaction as the effect is what makes a
 * failure retryable: a rollback forgets the id too, so the sender's next
 * attempt is processed rather than mistaken for a duplicate.
 */

const MAX_ID = 200;

export type ProviderEventResult =
  | { status: 404 | 401 | 400; body: { ok: false } }
  | {
      status: 200;
      body: {
        ok: true;
        outcome: "applied" | "duplicate" | "stale" | "unknownSubject" | "ignored";
        joined?: string[];
        left?: string[];
      };
    };

interface IncomingEvent {
  id: string;
  source: string;
  type: string;
  /** When the provider says this was true; the receipt time when absent or unreadable. */
  time: Date;
  subject?: unknown;
  data?: unknown;
}

function parseEvent(raw: string): IncomingEvent | null {
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return null;
  }
  if (body === null || typeof body !== "object" || Array.isArray(body)) return null;
  const e = body as Record<string, unknown>;
  if (typeof e.id !== "string" || e.id.length === 0 || e.id.length > MAX_ID) return null;
  if (typeof e.source !== "string" || e.source.length === 0 || e.source.length > MAX_ID) return null;
  if (typeof e.type !== "string") return null;
  const stated = typeof e.time === "string" ? new Date(e.time) : null;
  const time = stated && !Number.isNaN(stated.getTime()) ? stated : new Date();
  return { id: e.id, source: e.source, type: e.type, time, subject: e.subject, data: e.data };
}

const CLAIMS_EVENT = /\.(created|updated|deleted)$/;

export async function handleProviderEvent(
  slug: string,
  rawBody: Buffer,
  signature: string | undefined,
): Promise<ProviderEventResult> {
  const provider = await withData(ANONYMOUS, (ctx) => interopRepo.findVerificationProviderBySlug(ctx, slug));
  // A disabled provider is not heard from: 404, as for one that does not exist.
  if (!provider || provider.disabledAt != null || !provider.webhookSecretEnc) {
    return { status: 404, body: { ok: false } };
  }

  const raw = rawBody.toString("utf8");
  const verdict = verifySignature(decryptSecret(provider.webhookSecretEnc), raw, signature);
  if (!verdict.ok) return { status: 401, body: { ok: false } };

  const event = parseEvent(raw);
  if (!event) return { status: 400, body: { ok: false } };

  const data = event.data;
  const subject = typeof event.subject === "string" ? event.subject : undefined;
  const usable =
    CLAIMS_EVENT.test(event.type) &&
    subject !== undefined &&
    data !== null &&
    typeof data === "object" &&
    !Array.isArray(data);

  /**
   * THE DEDUPE KEY IS THE PROVIDER, not the `source` the body declares: the
   * body is the sender's to write, and the secret that signed it is the
   * provider's — so the provider is who the id is unique for.
   */
  const dedupeSource = `verification:${provider.slug}`;

  const userId = usable
    ? await withData(ANONYMOUS, (ctx) => verificationsRepo.verificationUserForSub(ctx, provider.id, subject))
    : null;

  if (userId == null) {
    const fresh = await withData(ANONYMOUS, (ctx) =>
      verificationsRepo.markEventProcessed(ctx, dedupeSource, event.id),
    );
    return {
      status: 200,
      body: { ok: true, outcome: !fresh ? "duplicate" : usable ? "unknownSubject" : "ignored" },
    };
  }

  return withData({ id: userId, isStaff: false }, async (ctx) => {
    if (!(await verificationsRepo.markEventProcessed(ctx, dedupeSource, event.id))) {
      return { status: 200 as const, body: { ok: true as const, outcome: "duplicate" as const } };
    }
    /**
     * OUT OF ORDER: a retried older event must not undo a newer word (a
     * `member.updated` from before a `member.deleted` would join a resigned
     * member again). The stored claims carry the time they were true
     * (`claims_at`); an older event is recorded as handled and changes nothing.
     */
    const applied = await verificationsRepo.updateOwnVerificationClaims(
      ctx,
      userId,
      provider.id,
      data as Record<string, unknown>,
      event.time,
    );
    if (!applied) return { status: 200 as const, body: { ok: true as const, outcome: "stale" as const } };
    const outcome: RulesOutcome = await applyVerificationRules(ctx, userId);
    return { status: 200 as const, body: { ok: true as const, outcome: "applied" as const, ...outcome } };
  });
}
