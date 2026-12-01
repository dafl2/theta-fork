import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { createWriteStream } from "node:fs";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as WebReadableStream } from "node:stream/web";
import { config } from "../../config.ts";
import { ANONYMOUS, uploadsRepo, withData } from "../../data/index.ts";
import type { ProcessedMedia, UploadRow } from "../../data/uploads.ts";
import { signatureExpiry } from "../media/sign-url.ts";
import { observeVideoSettled, settleReferrers, type SettleResult } from "./transcode.ts";

/**
 * BUNNY STREAM — the video host (OSO-645, fase 1: OSO-652)
 *
 * Video moves to Bunny Stream; nothing else does. This module is everything
 * that speaks Bunny's language: the two API calls the ingest path needs, the
 * TUS presign the composer uploads with (V4), the webhook signature check
 * (V5), and the ONE status mapping that both the webhook and the sweep apply.
 *
 * WHAT THE PHASE 0 SPIKE ESTABLISHED, and this file assumes (findings on
 * OSO-645, 2026-09-09):
 *
 *   * The webhook is HMAC-SHA256, hex, over the RAW body, keyed with the
 *     library's READ-ONLY API key. There is no separate webhook secret.
 *   * Every event is delivered AT LEAST TWICE (~1 s apart), and near-
 *     simultaneous events arrive out of order (6 → 0 → 7 was observed). The
 *     mapping below is therefore idempotent and order-tolerant, which
 *     `finishProcessing`'s `WHERE status = 'processing'` gives for free.
 *   * A 30 s clip took ~27 min in the FREE ENCODING QUEUE and <30 s actually
 *     encoding. Bunny's status is the truth; a clock is not (V5). Nothing in
 *     this module times an upload out.
 *
 * TESTS REPLACE THE HTTP EDGE, NOT THE MODULE. `setBunnyApi()` swaps the two
 * API calls the way `MediaTools` swaps ffmpeg in `transcode.ts`, so the
 * mapping, the webhook route and the sweep are driven through every branch
 * with no network.
 */

/* ------------------------------------------------------------- the statuses */

/**
 * Bunny's video status enum — webhook `Status` and the API's `status` share
 * it. Only the four load-bearing members are named; everything else is
 * "still in flight" and maps to no transition at all.
 *
 *   0 queued        1 processing     2 encoding
 *   3 finished (every resolution)    4 resolution finished (FIRST — NOT enough)
 *   5 failed        6 upload started 7 upload finished
 *   8 upload failed
 */
/**
 * 4 IS NOT `ready`, AND THAT COST A PRODUCTION VIDEO ITS FIRST IMPRESSION
 * (OSO-714). It means the FIRST rendition is written, not the ladder: in the
 * 77 seconds between 4 and 3 on a real upload, Bunny's master playlist already
 * advertised 720p and 1080p, the CDN answered 404 for both, hls.js treated
 * that as fatal, the MP4 fallback named `play_1080p.mp4` — which did not exist
 * either — and the member was told their BROWSER could not play video.
 *
 * So the transition is 3, and 4 is progress like 1 and 2. The cost is the gap
 * between them, measured at 77 s against a total wait of 18 minutes, nearly
 * all of it Bunny's free queue. `sweepBunnyUploads` carries the safety net for
 * a video that somehow never reports 3.
 */
export const BUNNY_STATUS = {
  finished: 3,
  firstResolutionReady: 4,
  failed: 5,
  uploadFailed: 8,
} as const;

/** What one Bunny status means for `uploads.status`. */
export function bunnyOutcome(status: number): "ready" | "failed" | null {
  if (status === BUNNY_STATUS.finished) return "ready";
  if (status === BUNNY_STATUS.failed) return "failed";
  if (status === BUNNY_STATUS.uploadFailed) return "failed";
  return null;
}

/* ------------------------------------------------------------- the API edge */

export interface BunnyVideo {
  guid: string;
  status: number;
  width: number | null;
  height: number | null;
  /** Whole seconds (Bunny's `length`); `null` where Bunny says 0 — not yet
   *  encoded, or not known (OSO-1158). */
  length: number | null;
}

/** The calls this service makes. Swapped whole by tests. */
export interface BunnyApi {
  /** `POST /library/{id}/videos` — mints the video, returns its GUID. */
  createVideo(title: string): Promise<{ guid: string }>;
  /** `GET /library/{id}/videos/{guid}` — the V5 poll, and the metadata read. */
  getVideo(guid: string): Promise<BunnyVideo | null>;
  /**
   * `DELETE /library/{id}/videos/{guid}` — the reaper's (OSO-701). A video
   * Bunny no longer has (404) is already the outcome asked for, and answers
   * `false`; `true` means this call deleted it.
   */
  deleteVideo(guid: string): Promise<boolean>;
}

const BASE = "https://video.bunnycdn.com";

function realApi(): BunnyApi {
  const bunny = config().bunny;
  if (!bunny) {
    throw new Error("Bunny API used while VIDEO_HOST is local — caller bug");
  }
  const headers = {
    AccessKey: bunny.streamApiKey,
    accept: "application/json",
    "content-type": "application/json",
  };
  return {
    async createVideo(title) {
      const res = await fetch(`${BASE}/library/${bunny.libraryId}/videos`, {
        method: "POST",
        headers,
        body: JSON.stringify({ title }),
      });
      if (!res.ok) {
        throw new Error(`Bunny createVideo answered ${res.status}`);
      }
      const body = (await res.json()) as { guid?: string };
      if (!body.guid) throw new Error("Bunny createVideo returned no guid");
      return { guid: body.guid };
    },
    async getVideo(guid) {
      const res = await fetch(
        `${BASE}/library/${bunny.libraryId}/videos/${guid}`,
        { headers },
      );
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`Bunny getVideo answered ${res.status}`);
      const body = (await res.json()) as {
        guid: string;
        status: number;
        width?: number;
        height?: number;
        length?: number;
      };
      return {
        guid: body.guid,
        status: body.status,
        width: body.width || null,
        height: body.height || null,
        length: body.length ? Math.round(body.length) : null,
      };
    },
    async deleteVideo(guid) {
      const res = await fetch(
        `${BASE}/library/${bunny.libraryId}/videos/${guid}`,
        { method: "DELETE", headers },
      );
      if (res.status === 404) return false;
      if (!res.ok) throw new Error(`Bunny deleteVideo answered ${res.status}`);
      return true;
    },
  };
}

let currentApi: BunnyApi | null = null;

export function bunnyApi(): BunnyApi {
  return currentApi ?? (currentApi = realApi());
}

/** Test seam, exactly like `MediaTools`. Pass `null` to restore the real one. */
export function setBunnyApi(api: BunnyApi | null): void {
  currentApi = api;
}

/* ------------------------------------------------------ the TUS credentials */

/**
 * The presigned header set `tus-js-client` sends to
 * `https://video.bunnycdn.com/tusupload` (V4). The signature is Bunny's
 * documented `sha256hex(libraryId + apiKey + expires + videoId)`; verified
 * byte-for-byte in the Phase 0 spike, including resume via HEAD → offset.
 *
 * SIX HOURS of validity. The credential has to outlive a 2 GB upload on a slow
 * phone connection (2 GB at 1 MB/s is ~35 min) plus every resume the member's
 * commute forces on it. It authorizes exactly one video id, which this server
 * minted for this member seconds ago, so the width of the window buys an
 * attacker nothing but more time to finish the member's own upload.
 */
const TUS_CREDENTIAL_TTL_SECONDS = 6 * 60 * 60;

export interface TusCredentials {
  endpoint: string;
  expires: number;
  headers: {
    AuthorizationSignature: string;
    AuthorizationExpire: string;
    VideoId: string;
    LibraryId: string;
  };
}

export function tusCredentials(videoGuid: string): TusCredentials {
  const bunny = config().bunny;
  if (!bunny) {
    throw new Error("TUS credentials minted while VIDEO_HOST is local");
  }
  const expires =
    Math.floor(Date.now() / 1000) + TUS_CREDENTIAL_TTL_SECONDS;
  const signature = createHash("sha256")
    .update(bunny.libraryId + bunny.streamApiKey + expires + videoGuid)
    .digest("hex");
  return {
    endpoint: "https://video.bunnycdn.com/tusupload",
    expires,
    headers: {
      AuthorizationSignature: signature,
      AuthorizationExpire: String(expires),
      VideoId: videoGuid,
      LibraryId: bunny.libraryId,
    },
  };
}

/* --------------------------------------------------------- webhook signature */

/**
 * `X-BunnyStream-Signature` — HMAC-SHA256 hex over the RAW body, keyed with
 * the READ-ONLY API key. Constant-time for the same reason
 * `verifyMediaSignature` is: the signature is the only secret in the
 * comparison. The raw buffer, never a re-serialized parse — key order or
 * whitespace differences would fail every genuine event.
 */
export function verifyBunnyWebhook(
  rawBody: Buffer,
  signature: string | undefined,
): boolean {
  const bunny = config().bunny;
  if (!bunny || !signature) return false;
  const expected = Buffer.from(
    createHmac("sha256", bunny.readonlyApiKey).update(rawBody).digest("hex"),
  );
  const actual = Buffer.from(signature);
  if (expected.length !== actual.length) return false;
  return timingSafeEqual(expected, actual);
}

/* ------------------------------------------------------- the rollout metrics */

/**
 * WHAT WE MEASURE AT CUTOVER, AND WHY IT IS LOG LINES (OSO-655 step 2).
 *
 * The rollout runbook has one open cost question: the free encoding queue has
 * no SLA, and Premium Encoding (~$0.125 per source-minute at our ladder) buys
 * queue priority and nothing else. Answering it needs the real distribution of
 * time-to-playable on prod traffic, not the two Phase 0 samples.
 *
 * PURE JSON, NO `[theta-bunny]` PREFIX, unlike the warn below. These lines are
 * read by Loki's `| json` parser, which wants the whole line to be one object;
 * the `evt` field is the selector instead of the prefix. One object per line,
 * flat, with stable keys and durations as bare numbers so `quantile_over_time`
 * can aggregate them without a regex.
 *
 * TWO SHAPES, WITH DIFFERENT DELIVERY GUARANTEES — this is the part to get
 * right before writing a query against them:
 *
 *   * `bunny.event` is AT-LEAST-ONCE. It is one line per verified webhook
 *     delivery, and the spike proved Bunny sends most events twice (~1 s
 *     apart) and some once. Use it to read ONE video's timeline, never to
 *     count anything.
 *   * `bunny.settled` is EXACTLY-ONCE per upload. It is emitted only behind
 *     `won`, i.e. only by the call that actually moved the row out of
 *     `processing`, which `finishProcessing`'s `WHERE status = 'processing'`
 *     makes a single winner. Count with this one.
 *
 * WHY `total_s` AND NOT A QUEUE FIGURE. The queue starts when the member's
 * bytes finish arriving — Bunny status 7 — which reaches us as a separate HTTP
 * request half an hour before the row settles, in a process that may not be
 * this one. Nothing else carries that instant: Bunny's own `dateUploaded` is
 * the `createVideo` moment (verified against the spike's captured timeline —
 * it precedes the status-6 event), so it says no more than our `created_at`
 * does. Deriving the exact queue segment therefore means joining two lines on
 * `guid`, which the runbook shows and LogQL cannot do in one query. `total_s`
 * is the single-line number: ticket-mint to playable, which overstates the
 * queue by the member's own transfer — and the spike measured that at seconds
 * against ~34 minutes of queue. Store the instant on the row instead and this
 * becomes exact; that was the deliberate trade for not migrating the table.
 */
const BUNNY_PHASE: Record<number, string> = {
  0: "queued",
  1: "processing",
  2: "encoding",
  3: "finished",
  4: "resolution-ready",
  5: "failed",
  6: "upload-started",
  7: "upload-finished",
  8: "upload-failed",
};

/** Bunny's status number as a word, so a log reader needs no lookup table. */
export function bunnyPhase(status: number): string {
  return BUNNY_PHASE[status] ?? "unknown";
}

/**
 * WHY `console.log` AND NOT FASTIFY'S PINO. The sweep runs in the WORKER, which
 * has no Fastify instance and no logger (`src/worker.ts` uses `console` for
 * everything); the webhook runs in the API, which has both. Emitting through
 * `app.log` on one side would give the two halves of one measurement different
 * shapes and different field names, and the single Loki selector these lines
 * exist for would stop matching half of them. `pino` is not a direct
 * dependency either — only `fastify` is. So: the one call both processes can
 * make identically. Each line carries its own `at`, so the two stdout streams
 * interleaving (pino writes fd 1 through sonic-boom) costs nothing to read.
 *
 * IT HONOURS `LOG_LEVEL: "silent"` AND NOTHING ELSE, which `console` does not
 * give for free. `silent` means print nothing and is what `vitest.config.ts`
 * sets so a passing run prints only test output. It deliberately does NOT
 * suppress at `warn`/`error` the way an `info` line would: this is the
 * measurement, not chatter, and an operator turning verbosity down to quiet a
 * noisy deploy must not silently lose the number the rollout is being judged
 * on. Losing it would look exactly like a queue with no uploads in it.
 */
export function logBunny(fields: Record<string, unknown>): void {
  if (config().LOG_LEVEL === "silent") return;
  // eslint-disable-next-line no-console
  console.log(JSON.stringify({ at: new Date().toISOString(), ...fields }));
}

/**
 * One verified webhook delivery. Logged for EVERY status, including the
 * 0/1/2/6/7 progress events the mapping ignores — those are the only record
 * that exists of when the bytes landed and when Bunny picked the video up, and
 * they are what makes the queue/encode split recoverable at all.
 */
export function logBunnyEvent(
  guid: string,
  uploadId: number | null,
  status: number,
): void {
  logBunny({
    evt: "bunny.event",
    guid,
    upload: uploadId,
    status,
    phase: bunnyPhase(status),
  });
}

/** Which path settled the row. A prod cutover that forgot to repoint the
 * webhook still works — the sweep catches every video minutes later — and this
 * field is the only thing that would say so. */
export type BunnySettleSource = "webhook" | "sweep";

/* ------------------------------------------------------------- the mapping */

export interface BunnyApplyResult {
  /** What the row became, or null when the status maps to no transition. */
  outcome: "ready" | "failed" | null;
  /** Whether THIS call made the transition (`finishProcessing` won). */
  won: boolean;
  settled?: SettleResult;
}

/**
 * Apply one Bunny status to one upload row — THE mapping (V5), used by the
 * webhook route and by the sweep so the two cannot drift.
 *
 *   3 (all resolutions)   → `ready` + settle: the post/message publishes when
 *                           the whole ladder is written.
 *   4 (first resolution)  → NOTHING but a timestamp. It used to publish, and
 *                           OSO-714 is what that cost: the master playlist
 *                           advertises rungs the CDN 404s for another minute,
 *                           and the member is told their browser is at fault.
 *                           The stamp is the sweep's clock for a ladder that
 *                           never finishes.
 *   5 / 8                 → `failed` + settle (the `media_failed`
 *                           notification path).
 *   everything else       → nothing. 0/1/2/6/7 are progress, not verdicts.
 *
 * ON `ready`, DIMENSIONS AND LENGTH ARE BEST-EFFORT. The row was inserted with
 * `width`/`height` null (the server never saw the bytes), and the player sizes
 * to the video's aspect (V8) — portrait must not open as a 16:9 box. A
 * metadata read that fails must not cost the member their post, so a throw
 * here downgrades to "ready, unsized"; `finishProcessing` then keeps the row's
 * own values.
 *
 * `video` MAY BE PASSED IN. The sweep has already fetched the full object
 * (status + dimensions), so it hands it here rather than making this fetch a
 * second Bunny call. The webhook has not, and passes nothing — but it also only
 * gets here for a row that was still `processing` a moment ago (the caller
 * short-circuits an already-settled row), so the guaranteed-duplicate and
 * late-`3`-after-`4` events do not reach this fetch at all.
 *
 * `source` NAMES THE CALLER for the `bunny.settled` line and does nothing
 * else. It is required rather than defaulted because the webhook-vs-sweep
 * split is the measurement (see the metrics header), and a default would
 * silently attribute a new call site to whichever path was more convenient.
 */
export async function applyBunnyStatus(
  row: UploadRow,
  bunnyStatus: number,
  source: BunnySettleSource,
  video?: BunnyVideo | null,
): Promise<BunnyApplyResult> {
  /**
   * THE CLOCK THE SAFETY NET READS (OSO-714). Status 4 moves no row — `ready`
   * is 3 — but it is the moment worth remembering: everything after it is the
   * rest of the ladder, and a video that never gets there needs publishing on
   * its own timer. Stamped here so both callers cover it, the webhook and the
   * sweep, and written once (`markBunnyFirstResolution` ignores a row that
   * already has it) because Bunny delivers every event at least twice.
   */
  if (bunnyStatus === BUNNY_STATUS.firstResolutionReady && row.externalId != null) {
    await withData(ANONYMOUS, (ctx) =>
      uploadsRepo.markBunnyFirstResolution(ctx, row.id, new Date()),
    );
  }

  const outcome = bunnyOutcome(bunnyStatus);
  if (!outcome || row.externalId == null) return { outcome: null, won: false };

  let media: ProcessedMedia | undefined;
  if (outcome === "ready") {
    try {
      const meta = video ?? (await bunnyApi().getVideo(row.externalId));
      const sized = Boolean(meta?.width && meta.height);
      if (meta && (sized || meta.length != null)) {
        media = {
          // The row already describes the member's file; only the dimensions
          // and the length (OSO-1158) are news. Restated because
          // `finishProcessing` writes the description in one statement,
          // deliberately (see its header).
          sha1: row.sha1,
          url: row.url,
          extension: row.extension,
          contentType: row.contentType,
          filesize: row.filesize,
          width: sized ? meta.width : row.width,
          height: sized ? meta.height : row.height,
          durationSeconds: meta.length,
        };
      }
    } catch {
      media = undefined;
    }
  }

  const won = await withData(ANONYMOUS, (ctx) =>
    uploadsRepo.finishProcessing(ctx, row.id, outcome, media),
  );
  if (!won) return { outcome, won: false };

  // Behind `won`, so exactly one line per upload however many duplicate
  // deliveries and sweep ticks race for it.
  logBunny({
    evt: "bunny.settled",
    guid: row.externalId,
    upload: row.id,
    outcome,
    source,
    status: bunnyStatus,
    /**
     * WHAT BUNNY ACTUALLY SAID, when that differs from the verdict we applied
     * (OSO-714). The sweep's stuck-ladder net publishes a status-4 video by
     * handing this function a synthesised 3; without these two fields a Loki
     * query cannot tell that apart from a genuine ladder completion, and the
     * one signal that the net is firing more than it should would be invisible.
     */
    ...(video != null && video.status !== bunnyStatus
      ? { bunny_status: video.status, safety_net: true }
      : {}),
    total_s: Math.round((Date.now() - row.createdAt.getTime()) / 100) / 10,
  });
  // The same ready-time histogram the local pipeline feeds (OSO-1450), so
  // the two hosts can be compared before VIDEO_HOST flips.
  observeVideoSettled("bunny", outcome, row.createdAt);

  const settled = await settleReferrers(row.id);
  return { outcome, won: true, settled };
}

/* --------------------------------------------------------------- the sweep */

/**
 * Don't poll a row the webhook is about to answer for: a fresh upload gets
 * this long before the sweep asks Bunny about it. It is a de-duplication
 * grace, not a deadline — see `bunnyProcessingRows`.
 */
const SWEEP_GRACE_MINUTES = 5;

/**
 * An upload whose bytes NEVER FINISHED ARRIVING (Bunny still reports
 * queued/upload-started) is abandoned after this long — the member closed the
 * composer mid-TUS and is not coming back. This is the ONE clock in the Bunny
 * pipeline, and it times out the member's own transfer, never Bunny's queue:
 * a row Bunny reports as uploaded/processing/encoding waits indefinitely,
 * because the Phase 0 measurements say the free queue legitimately takes that
 * long. 24 h matches §1.11's unused-upload reaping window.
 */
const ABANDONED_UPLOAD_HOURS = 24;

/** Statuses that mean "the bytes are not all here yet". */
const AWAITING_BYTES = new Set([0, 6]);

/**
 * How long a video may sit at "first resolution ready" before the sweep
 * publishes it anyway — see the verdict below. Longer than the 77 s measured
 * between 4 and 3 in prod by a wide margin, so a normal upload is always
 * settled by its own status-3 webhook and never by this.
 */
const STUCK_AT_FIRST_RESOLUTION_MINUTES = 10;

/**
 * The V5 poll: every `host=bunny` row still `processing`, checked against
 * Bunny's own answer and put through THE SAME mapping the webhook applies.
 * Runs on `theta.reap-stuck-uploads`' schedule, beside the local sweep.
 *
 * A row whose video is GONE from Bunny (404) is failed too: nothing will ever
 * finish it, and the member deserves the `media_failed` notification over a
 * spinner that never stops.
 */
export async function runBunnySweepJob(): Promise<{
  checked: number;
  ready: number;
  failed: number;
}> {
  if (!config().bunny) return { checked: 0, ready: 0, failed: 0 };

  const rows = await withData(ANONYMOUS, (ctx) =>
    uploadsRepo.bunnyProcessingRows(ctx, SWEEP_GRACE_MINUTES),
  );

  let ready = 0;
  let failed = 0;
  for (const row of rows) {
    if (row.externalId == null) continue;
    let video: BunnyVideo | null;
    try {
      video = await bunnyApi().getVideo(row.externalId);
    } catch (err) {
      // Bunny unreachable is the box's problem, not this row's: leave it for
      // the next tick rather than failing an upload over our own outage.
      // eslint-disable-next-line no-console
      console.error(`[theta-bunny] could not poll video ${row.externalId}:`, err);
      continue;
    }

    /**
     * Stamp the sighting before any verdict is reached: status 4 IS the thing
     * being timed, and on this path it produces no verdict at all, so a stamp
     * that waited for `applyBunnyStatus` would never be written and the net
     * below could never fire. The webhook path stamps inside that function,
     * where it does run for every status.
     */
    if (video?.status === BUNNY_STATUS.firstResolutionReady) {
      await withData(ANONYMOUS, (ctx) =>
        uploadsRepo.markBunnyFirstResolution(ctx, row.id, new Date()),
      );
      row.bunnyFirstResolutionAt ??= new Date();
    }

    const abandoned =
      row.createdAt.getTime() <
      Date.now() - ABANDONED_UPLOAD_HOURS * 60 * 60 * 1000;
    /**
     * THE SAFETY NET FOR A LADDER THAT NEVER FINISHES (OSO-714). `ready` is
     * status 3, so a video that sits at 4 — one rendition written and the rest
     * never reported — would otherwise wait for a webhook that never comes and
     * hold its post back forever. After `STUCK_AT_FIRST_RESOLUTION_MINUTES`
     * AT STATUS 4 the sweep publishes it anyway.
     *
     * MEASURED FROM `bunnyFirstResolutionAt`, NEVER FROM `createdAt`, and the
     * first cut of this PR got that wrong in a way review caught: a row's age
     * is mostly Bunny's queue — 18 minutes in the measurement — so by the time
     * status 4 arrives the row is already older than any threshold worth
     * setting, and the sweep (every 5 minutes) would publish inside the very
     * 77-second window this issue is about, for roughly one upload in four.
     * The column is stamped on the first status-4 sighting and never moves.
     */
    const seenAt = row.bunnyFirstResolutionAt?.getTime();
    const stuckAtFirstResolution =
      video?.status === BUNNY_STATUS.firstResolutionReady &&
      seenAt != null &&
      seenAt < Date.now() - STUCK_AT_FIRST_RESOLUTION_MINUTES * 60 * 1000;
    const verdict: number | null =
      video == null
        ? BUNNY_STATUS.uploadFailed
        : bunnyOutcome(video.status) != null
          ? video.status
          : stuckAtFirstResolution
            ? BUNNY_STATUS.finished
            : AWAITING_BYTES.has(video.status) && abandoned
              ? BUNNY_STATUS.uploadFailed
              : null;
    if (verdict == null) continue;

    /**
     * Hand the already-fetched object across so the ready arm does not fetch
     * it again (the 404 arm has no object, and its outcome needs no
     * dimensions) — EXCEPT on the stuck-ladder net, where the dimensions are
     * the problem (the length is not, and travels). `bunnyMp4Name` reads them
     * to name the MP4 fallback, and the SOURCE dimensions name
     * `play_1080p.mp4`, which is precisely the rung a video stuck at status 4
     * does not have. Publishing without them names
     * `play_360p.mp4` — the rung Bunny writes first, and the only one such a
     * video is known to have. The player's own frame falls back to 16:9 for a
     * row with no dimensions, which is a worse layout for one minute of a
     * portrait clip and better than a video that cannot be played at all.
     */
    const applied = await applyBunnyStatus(
      row,
      verdict,
      "sweep",
      stuckAtFirstResolution && video != null
        ? { ...video, width: null, height: null }
        : video,
    );
    if (!applied.won) continue;
    if (applied.outcome === "ready") ready += 1;
    if (applied.outcome === "failed") {
      failed += 1;
      // eslint-disable-next-line no-console
      console.warn(
        `[theta-bunny] upload ${row.id} (${row.externalId}) marked failed ` +
          `by the sweep (bunny status ${video?.status ?? "gone"})`,
      );
    }
  }

  return { checked: rows.length, ready, failed };
}

/* ---------------------------------------------------- CDN delivery (V7) */

/**
 * Bunny CDN URL token authentication — the DIRECTORY-token flavour, which the
 * Phase 0 spike proved works on a Stream pull zone (the widely-cited claim that
 * it does not is wrong; the trick is that `token_path` must be INSIDE the hash):
 *
 *   token = base64url(sha256(TOKEN_KEY + token_path + expires + "token_path=" + token_path))
 *
 * One token per video per hour-window authorizes the whole `/{guid}/` tree —
 * playlist, child playlists, every segment, the MP4s, the thumbnail, the
 * original. That is what lets the proxy hand out ONE query string and append it
 * to every rewritten URL, and what lets native players follow the segment URLs
 * with no client hook (V7).
 *
 * HOUR-ROUNDED, sharing `signatureExpiry`'s window, so the signed playlist the
 * proxy returns is byte-identical for every viewer in the window and caches.
 */
export function bunnyDirectoryQuery(guid: string): string {
  const bunny = config().bunny;
  if (!bunny) throw new Error("bunnyDirectoryQuery while VIDEO_HOST is local");
  const tokenPath = `/${guid}/`;
  const expires = signatureExpiry();
  const token = createHash("sha256")
    .update(bunny.tokenKey + tokenPath + expires + `token_path=${tokenPath}`)
    .digest("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=/g, "");
  return `token=${token}&expires=${expires}&token_path=${encodeURIComponent(tokenPath)}`;
}

/** An absolute, signed CDN URL for one file under a video's directory. */
export function bunnyCdnUrl(guid: string, file: string): string {
  const bunny = config().bunny;
  if (!bunny) throw new Error("bunnyCdnUrl while VIDEO_HOST is local");
  return `https://${bunny.cdnHost}/${guid}/${file}?${bunnyDirectoryQuery(guid)}`;
}

/**
 * The MP4 fallback filename for a video of these dimensions (V8's last resort).
 *
 * NOT A CONSTANT, because BUNNY DOES NOT UPSCALE. A 480p phone clip has no
 * `play_720p.mp4` — the ladder tops out at the source, so a hardcoded 720p
 * would 302 to a 404 on the CDN. The rungs are 360/720/1080 against the SHORT
 * edge (portrait 1080x1920 produces play_1080p at 1080 wide; the spike
 * confirmed the number tracks the short edge), so we pick the largest rung the
 * source actually reached.
 *
 * Dimensions come off the row (filled by `applyBunnyStatus` when the video went
 * ready). Null — a video whose metadata read failed — falls to the 360p floor,
 * the rendition most likely to exist for any source we would accept.
 */
/** The MP4 fallback rungs, largest first (see `bunnyMp4Name`). */
export const BUNNY_MP4_RUNGS: readonly string[] = ["play_1080p.mp4", "play_720p.mp4", "play_360p.mp4"];

export function bunnyMp4Name(
  width: number | null,
  height: number | null,
): string {
  const shortEdge = width && height ? Math.min(width, height) : 0;
  if (shortEdge >= 1080) return "play_1080p.mp4";
  if (shortEdge >= 720) return "play_720p.mp4";
  return "play_360p.mp4";
}

/**
 * Fetch Bunny's master playlist and rewrite it so each child playlist points
 * back at the API (`childUrl(name)`), where the same visibility check runs
 * again before the segments are signed. Returns null if the CDN refuses — the
 * caller answers 404, never a 500 naming Bunny.
 */
export async function proxyMasterPlaylist(
  guid: string,
  childUrl: (name: string) => string,
): Promise<string | null> {
  const body = await fetchCdnText(guid, "playlist.m3u8");
  if (body == null) return null;
  return body
    .split("\n")
    .map((line) => {
      if (!line) return line;
      // A tag line can still name a child playlist — `#EXT-X-MEDIA:…,URI="audio.m3u8"`
      // for a split audio/subtitle rendition, `#EXT-X-I-FRAME-STREAM-INF` for
      // trick-play. Standard Bunny H.264 muxes audio, so these are rare, but an
      // un-rewritten URI would resolve against the master's API path and 404.
      if (line.startsWith("#")) {
        return line.replace(/URI="([^"]+)"/, (_m, u) => `URI="${childUrl(u)}"`);
      }
      return childUrl(line.trim());
    })
    .join("\n");
}

/**
 * Fetch one child playlist and rewrite every segment (and `#EXT-X-MAP:URI`) to
 * an ABSOLUTE, directory-token-signed CDN URL. The segments then stream
 * straight from Bunny — the API never touches a video byte (V7).
 */
export async function proxyChildPlaylist(
  guid: string,
  child: string,
): Promise<string | null> {
  const body = await fetchCdnText(guid, child);
  if (body == null) return null;
  const dir = child.includes("/") ? child.slice(0, child.lastIndexOf("/") + 1) : "";
  const absolute = (name: string) =>
    bunnyCdnUrl(guid, name.startsWith("/") ? name.slice(1) : dir + name);
  return body
    .split("\n")
    .map((line) => {
      if (!line) return line;
      if (line.startsWith("#")) {
        return line.replace(/URI="([^"]+)"/, (_m, u) => `URI="${absolute(u)}"`);
      }
      return absolute(line.trim());
    })
    .join("\n");
}

/**
 * Download one file of a video's CDN directory (`original`, `play_720p.mp4`)
 * to `dest`, STREAMED to disk — an original can be gigabytes (OSO-1450 stage
 * 4). The same signed URL the data export reads originals through.
 *
 * `false` ONLY for a 404, which is what the CDN answers for a file a video
 * does not have (OSO-714 saw it for a missing rung). Everything else THROWS,
 * a 403 included: a refusal is a token or a library setting gone wrong, and
 * reading it as "missing" would send every video to the MP4 fallback and
 * delete its only original on Bunny (review of #897, S1).
 */
export async function downloadCdnFile(guid: string, file: string, dest: string): Promise<boolean> {
  const res = await fetch(bunnyCdnUrl(guid, file));
  if (res.status === 404) {
    await res.body?.cancel();
    return false;
  }
  if (!res.ok || !res.body) throw new Error(`Bunny CDN answered ${res.status} for ${guid}/${file}`);
  await pipeline(
    Readable.fromWeb(res.body as WebReadableStream<Uint8Array>),
    createWriteStream(dest),
  );
  return true;
}

/** GET a text file from the video's CDN directory with a signed URL. */
async function fetchCdnText(guid: string, file: string): Promise<string | null> {
  try {
    const res = await fetch(bunnyCdnUrl(guid, file));
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}
