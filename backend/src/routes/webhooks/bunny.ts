import type { FastifyInstance } from "fastify";
import { ANONYMOUS, uploadsRepo, withData } from "../../data/index.ts";
import {
  applyBunnyStatus,
  logBunnyEvent,
  verifyBunnyWebhook,
} from "../../modules/uploads/bunny.ts";

/**
 * BUNNY STREAM WEBHOOK — OSO-645 V5.
 *
 * Bunny POSTs one of these every time a video changes state. It is the FAST
 * path to publishing an OSO-490 post: status 3 (every resolution written) is
 * what publishes, and this route is what turns that into `settleReferrers`.
 * Status 4 — the FIRST rendition — publishes nothing since OSO-714; it only
 * stamps the clock the sweep's safety net reads. The `theta.reap-stuck-uploads` sweep is the slow safety
 * net for events that never arrive (`runBunnySweepJob`).
 *
 * WHY IT IS A ROOT ROUTE, NOT `/api/v1`. It carries no session and speaks no
 * envelope; it authenticates with an HMAC over its whole body (a stronger
 * credential than the `X-Theta-Client` D6 guard the rest of the service uses,
 * which `src/auth/plugin.ts` therefore exempts this one path from). It is
 * hidden from the OpenAPI document the same way `/health` and `/uploads/*` are.
 *
 * WHY ITS OWN CONTENT-TYPE PARSER. The signature is over the RAW bytes Bunny
 * sent; the default JSON parser would hand back a re-serialisable object whose
 * key order and spacing need not match, and the HMAC would fail every genuine
 * event. This encapsulated plugin overrides `application/json` to keep the
 * buffer, for this scope only.
 *
 * WHAT THE SPIKE PROVED THIS HANDLER MUST TOLERATE (OSO-645, 2026-09-09):
 *   * DUPLICATES — every event arrived twice, ~1 s apart. Idempotent:
 *     `finishProcessing`'s `WHERE status='processing'` makes the second a
 *     no-op, so the second delivery settles nothing.
 *   * OUT-OF-ORDER — 6 → 0 → 7 was observed. The mapping reads the ROW's
 *     current status, never assumes an order, and ignores every progress
 *     status; only 3/4/5/8 move anything.
 */

interface BunnyWebhookBody {
  VideoLibraryId?: number;
  VideoGuid?: string;
  Status?: number;
}

export async function bunnyWebhookRoutes(app: FastifyInstance): Promise<void> {
  app.addContentTypeParser(
    "application/json",
    { parseAs: "buffer" },
    (_request, body, done) => done(null, body),
  );

  app.post("/hooks/bunny-stream", async (request, reply) => {
    const raw = request.body;
    if (!Buffer.isBuffer(raw)) {
      return reply.code(400).send({ ok: false });
    }

    const signature = request.headers["x-bunnystream-signature"];
    const sig = Array.isArray(signature) ? signature[0] : signature;
    if (!verifyBunnyWebhook(raw, sig)) {
      // Unsigned or wrong key. 401 and nothing else — we do not tell an
      // unauthenticated caller whether the video id it named exists.
      return reply.code(401).send({ ok: false });
    }

    let payload: BunnyWebhookBody;
    try {
      payload = JSON.parse(raw.toString("utf8")) as BunnyWebhookBody;
    } catch {
      return reply.code(400).send({ ok: false });
    }

    const guid = payload.VideoGuid;
    const status = payload.Status;
    if (typeof guid !== "string" || typeof status !== "number") {
      // A shape we do not recognise (a live-stream event, say). Acknowledged so
      // Bunny stops retrying; nothing to do.
      return reply.code(200).send({ ok: true });
    }

    const row = await withData(ANONYMOUS, (ctx) =>
      uploadsRepo.findByExternalId(ctx, guid),
    );

    // BEFORE the short-circuit below, and for every status including the ones
    // the mapping ignores. 7 (upload finished) is when the member's bytes
    // landed and the queue wait starts, and 1 (processing) is when Bunny
    // picked the video up — the pair the runbook subtracts to price Premium
    // Encoding. Nothing else records either instant, and neither moves a row,
    // so a line logged only where a transition happens would miss both.
    logBunnyEvent(guid, row?.id ?? null, status);

    // Only a row that is still `processing` has a transition left to make.
    // Skipping the rest here — no row, or one already `ready`/`failed` — is
    // what keeps the guaranteed duplicate and the late `3`-after-`4` from
    // costing a Bunny metadata fetch inside `applyBunnyStatus`. That call
    // stays idempotent regardless; this is the cheap short-circuit in front of
    // it, and `finishProcessing`'s `WHERE status='processing'` is still the
    // authority on races.
    if (row && row.status === "processing") {
      await applyBunnyStatus(row, status, "webhook");
    }

    return reply.code(200).send({ ok: true });
  });
}
