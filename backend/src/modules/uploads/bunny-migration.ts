import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { config } from "../../config.ts";
import { ANONYMOUS, uploadsRepo, withData } from "../../data/index.ts";
import type { UploadRow } from "../../data/uploads.ts";
import { enqueue, QUEUES } from "../notifications/queue.ts";
import { BUNNY_MP4_RUNGS, bunnyApi, downloadCdnFile, logBunny } from "./bunny.ts";
import { originalKey, posterKey, sourceKey, uploadStore } from "./store.ts";
import {
  ffmpegTools,
  processVideoFile,
  TranscodeRefused,
  TranscodeKilled,
  TranscodeTimedOut,
  type MediaTools,
  type ProcessedVideo,
} from "./transcode.ts";

/**
 * STAGE 4: MOVE THE EXISTING BUNNY VIDEOS TO OUR OWN STORAGE (OSO-1450)
 *
 * One job per `host='bunny'` row on `theta.bunny-migration`. Each is the
 * spec's four steps: download the original from the CDN, run the stage 1
 * pipeline on it (`processVideoFile`: MP4, poster, kept original), move the
 * row to `host='local'` in one statement, and only then delete the video on
 * Bunny.
 *
 * WHAT EACH ROW ENDS AS (the designer's call, spec "Stage 4"):
 *   ready       migrated as above. Its post or message is already published
 *               and stays so; media URLs are by id, so only `hlsUrl` changes
 *               (to null) for any client.
 *   failed      `host='local'`, still `failed`, no bytes, deleted on Bunny.
 *               Nothing republishes weeks later.
 *   processing  left alone ("waiting"). The Bunny sweep settles it; the
 *               operator enqueues again once it has.
 *
 * IT PUBLISHES NOTHING AND NOTIFIES NOBODY. It never calls `finishProcessing`
 * or `settleReferrers`: the row's status does not move (`moveBunnyToLocal`).
 *
 * IT NEVER DELAYS A MEMBER'S VIDEO. Its own queue, worked only by its own
 * worker process (`DEDICATED_QUEUES`, two cores), which fetches only while
 * `theta.transcode` has nothing waiting or running (`yieldsTo` in the pool),
 * and ffmpeg gets two threads here whatever `TRANSCODE_THREADS` says.
 *
 * IDEMPOTENT AND RESUMABLE, because the guid travels in the job:
 *   * a crash mid-download or mid-encode leaves the row on Bunny, untouched;
 *     the retry starts again in a fresh scratch directory, and every store
 *     write it repeats is to the same key;
 *   * a crash between the commit and the Bunny delete leaves a `local` row and
 *     a video on Bunny; the retry finds the row moved and does the delete;
 *   * a re-run after success finds no row naming the guid and repeats a
 *     delete Bunny answers 404 to, which `deleteVideo` treats as done.
 *
 * THE ONE RULE ABOUT DELETING: only when no row names the guid. That is true
 * only after our update has committed (it nulls `external_id`), and it also
 * keeps a guid that two rows share (an idempotent replay, see
 * `bytesSharedForJob`) until the last of them has moved.
 */

/** ffmpeg's core budget on this path: the migration pod's whole CPU limit. */
export const MIGRATION_THREADS = 2;

/**
 * pg-boss's expiry for one migration job. Generous because one row can run
 * two downloads and up to four ffmpeg calls of `RUN_TIMEOUT_MS` (45 min) each
 * — the original refused, then the MP4 fallback — and an expiry inside a live
 * run would hand the row out again. The cost is only that a job whose worker
 * crashed is retried this much later; every other row carries on meanwhile.
 */
export const MIGRATION_EXPIRE_SECONDS = 4 * 60 * 60;

const jobData = z.object({
  uploadId: z.number().int().positive(),
  guid: z.string().min(1),
});

export type MigrationOutcome =
  /** Moved to our storage by THIS run, from the original or an MP4 rendition. */
  | "migrated"
  /** A failed row, moved to `host='local'` with no bytes by this run. */
  | "failed-row"
  /** Still processing on Bunny; enqueue again once the sweep has settled it. */
  | "waiting"
  /**
   * Left on Bunny, undeleted: neither the original nor an MP4 could be had or
   * processed, or ffmpeg ran out of time. The owner decides.
   */
  | "stuck"
  /**
   * This run lost the row: it was moved by another run, deleted, or stamped
   * for the reaper while we encoded. What we stored for it is removed again.
   */
  | "lost-race"
  /** Nothing to move: a run before this one did, or the row is gone. */
  | "already-moved";

export interface MigrationResult {
  outcome: MigrationOutcome;
  /** Whether THIS run deleted the video on Bunny (false when Bunny no longer had it). */
  bunnyDeleted: boolean;
  /** Which CDN file became our copy: `original`, or an MP4 rung. */
  source?: string;
  plan?: ProcessedVideo["plan"];
  reason?: string;
}

/** One JSON line per row, like the `bunny.*` lines: `{evt="bunny.migrate"}` in Loki. */
function report(uploadId: number, guid: string, result: MigrationResult, started: number) {
  logBunny({
    evt: "bunny.migrate",
    upload: uploadId,
    guid,
    outcome: result.outcome,
    bunny_deleted: result.bunnyDeleted,
    ...(result.source ? { source: result.source } : {}),
    ...(result.plan ? { plan: result.plan } : {}),
    ...(result.reason ? { reason: result.reason } : {}),
    seconds: Math.round((Date.now() - started) / 100) / 10,
  });
  return result;
}

export async function runBunnyMigrationJob(
  data: Record<string, unknown>,
  tools: MediaTools = ffmpegTools(MIGRATION_THREADS),
): Promise<MigrationResult> {
  const { uploadId, guid } = jobData.parse(data);
  const started = Date.now();
  if (!config().bunny) {
    // The box's problem: the job is retried, and nothing is touched.
    throw new Error("the Bunny migration needs the five BUNNY_* settings");
  }

  const row = await withData(ANONYMOUS, (ctx) => uploadsRepo.findById(ctx, uploadId));
  let outcome: MigrationOutcome = "already-moved";
  let moved: { source: string; plan: ProcessedVideo["plan"] } | undefined;

  if (row?.host === "bunny" && row.externalId === guid) {
    if (row.status === "processing") {
      return report(uploadId, guid, { outcome: "waiting", bunnyDeleted: false }, started);
    }
    if (row.status === "failed") {
      const won = await withData(ANONYMOUS, (ctx) =>
        uploadsRepo.moveBunnyToLocal(ctx, uploadId, guid, null),
      );
      outcome = won ? "failed-row" : "lost-race";
    } else {
      const result = await migrateReady(row, guid, tools);
      if ("reason" in result) {
        // The owner decides about this row; it stays on Bunny, servable as before.
        return report(
          uploadId,
          guid,
          { outcome: "stuck", bunnyDeleted: false, reason: result.reason },
          started,
        );
      }
      moved = { source: result.source, plan: result.plan };
      outcome = result.won ? "migrated" : "lost-race";
    }
  }

  // Whatever happened above, delete only once NO row names the guid — which
  // is only true after a commit that moved the last one off it. A row the
  // reaper stamped still names it, and the reaper deletes it with the row.
  const stillNamed = await withData(ANONYMOUS, (ctx) =>
    uploadsRepo.findByExternalId(ctx, guid),
  );
  if (stillNamed) {
    return report(
      uploadId,
      guid,
      { outcome, bunnyDeleted: false, ...moved, reason: `guid still on upload ${stillNamed.id}` },
      started,
    );
  }
  const bunnyDeleted = await bunnyApi().deleteVideo(guid);
  return report(uploadId, guid, { outcome, bunnyDeleted, ...moved }, started);
}

/** Ends a row's attempt as `stuck`, skipping the fallback: see `TranscodeTimedOut`. */
class Stuck extends Error {}

/**
 * Download, process, commit — or say why not. The original first; if it is
 * missing (404) or the pipeline refuses it, Bunny's highest MP4 rendition, as
 * both the source and the kept original. A refusal of that too is the end,
 * and so is an ffmpeg timeout, a signal kill or a full disk at any point: they
 * say the clip is long for two threads or the box gave out, not that the
 * file is bad.
 *
 * A network or store failure, or any CDN answer but 200 and 404, THROWS
 * (pg-boss retries, nothing is committed).
 *
 * `won: false` when the row moved, went or was stamped for the reaper while we
 * encoded. What this run stored for it then belongs to no row, and is removed:
 * the kept original unless another run moved the row (it wrote the same key),
 * the MP4 and poster unless some row has that sha1 (review of #897, S4).
 */
async function migrateReady(
  row: UploadRow,
  guid: string,
  tools: MediaTools,
): Promise<{ source: string; plan: ProcessedVideo["plan"]; won: boolean } | { reason: string }> {
  const scratch = await mkdtemp(join(tmpdir(), "theta-bunny-migration-"));
  const reasons: string[] = [];
  const sourcePath = join(scratch, "source");
  const attempt = async (source: string): Promise<ProcessedVideo | null> => {
    try {
      return await processVideoFile({ uploadId: row.id, sourcePath, scratch, tools });
    } catch (err) {
      if (err instanceof TranscodeTimedOut || err instanceof TranscodeKilled) {
        throw new Stuck(`${source}: ${err.message}`);
      }
      if (!(err instanceof TranscodeRefused)) throw err;
      reasons.push(`${source}: ${err.message}`);
      return null;
    }
  };
  try {
    let processed: ProcessedVideo | null = null;
    let source = "original";

    if (await downloadCdnFile(guid, "original", sourcePath)) {
      processed = await attempt(source);
    } else {
      reasons.push("original: not on the CDN");
    }

    if (!processed) {
      await rm(sourcePath, { force: true });
      // The highest rung that exists; Bunny does not upscale, so a small
      // source has no 1080p.
      for (const rung of BUNNY_MP4_RUNGS) {
        if (!(await downloadCdnFile(guid, rung, sourcePath))) continue;
        source = rung;
        processed = await attempt(source);
        break;
      }
      if (!processed && source === "original") reasons.push("no MP4 rendition on the CDN");
    }
    if (!processed) return { reason: reasons.join("; ") };

    const media = processed.media;
    const won = await withData(ANONYMOUS, (ctx) =>
      uploadsRepo.moveBunnyToLocal(ctx, row.id, guid, media),
    );
    if (!won) await dropOrphanCopies(row.id, media.sha1);
    return { source, plan: processed.plan, won };
  } catch (err) {
    if (err instanceof Stuck) return { reason: [...reasons, err.message].join("; ") };
    throw err;
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

async function dropOrphanCopies(uploadId: number, sha1: string): Promise<void> {
  const store = uploadStore();
  const now = await withData(ANONYMOUS, (ctx) => uploadsRepo.findById(ctx, uploadId));
  if (now?.host !== "local") await store.delete(sourceKey(uploadId));
  if (!(await withData(ANONYMOUS, (ctx) => uploadsRepo.sha1InUse(ctx, sha1)))) {
    await store.delete(originalKey(sha1, "mp4"));
    await store.delete(posterKey(sha1));
  }
}

/* ------------------------------------------------------- the operator half */

/**
 * Enqueue jobs for the rows still on Bunny (`bunny-migration-main.ts enqueue`).
 *
 *   `ids`    only these rows: the canary, one or two rows checked by hand
 *            before the rest are let go (review of #897, B1).
 *   `limit`  at most this many, oldest first.
 *
 * `ready` and `failed` rows are enqueued. `processing` ones are listed as
 * waiting, for the sweep to settle first; rows the reaper has stamped are
 * listed as reaping, because it deletes them and their Bunny video itself.
 *
 * ONE PENDING JOB PER ROW: the queue's policy is `exclusive` (see
 * `QUEUE_OPTIONS` in notifications/worker.ts) and the singleton key is the
 * upload id, so pg-boss drops a send for a row whose job is still queued or
 * running. A re-run therefore only adds the rows that have none.
 */
export async function enqueueBunnyMigration(
  options: { ids?: readonly number[]; limit?: number } = {},
): Promise<{ sent: number[]; waiting: number[]; reaping: number[] }> {
  const wanted = options.ids ? new Set(options.ids) : null;
  const rows = (await withData(ANONYMOUS, (ctx) => uploadsRepo.bunnyRowsForMigration(ctx))).filter(
    (row) => !wanted || wanted.has(row.id),
  );
  const sent: number[] = [];
  const waiting: number[] = [];
  const reaping: number[] = [];
  for (const row of rows) {
    if (row.status === "processing") {
      waiting.push(row.id);
      continue;
    }
    if (row.reaping) {
      reaping.push(row.id);
      continue;
    }
    if (options.limit != null && sent.length >= options.limit) continue;
    const created = await enqueue(
      QUEUES.bunnyMigration,
      { uploadId: row.id, guid: row.externalId },
      {
        retryLimit: 3,
        expireInSeconds: MIGRATION_EXPIRE_SECONDS,
        singletonKey: String(row.id),
      },
    );
    // Not counted when pg-boss dropped it: that row's job is still pending.
    if (created !== false) sent.push(row.id);
  }
  return { sent, waiting, reaping };
}

/** What is still on Bunny, per status, with the ids, and which of them the reaper has (`… status`). */
export async function bunnyMigrationStatus(): Promise<Record<string, number[]>> {
  const rows = await withData(ANONYMOUS, (ctx) => uploadsRepo.bunnyRowsForMigration(ctx));
  const left: Record<string, number[]> = { ready: [], processing: [], failed: [] };
  for (const row of rows) (left[row.status] ??= []).push(row.id);
  return { ...left, reaping: rows.filter((r) => r.reaping).map((r) => r.id) };
}

/**
 * `enqueue`'s arguments: upload ids, `--limit N`, or `--all`. Null (usage,
 * exit 2) when they do not parse — and for NO arguments: "every row" must be
 * said out loud, so an unset `$ID` in the canary's command cannot enqueue the
 * whole library (review of #897, round 2, S1). `--all` takes nothing else.
 */
export function parseEnqueueArgs(args: readonly string[]): { ids?: number[]; limit?: number } | null {
  if (args.length === 1 && args[0] === "--all") return {};
  const ids: number[] = [];
  let limit: number | undefined;
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!;
    const n = Number(arg === "--limit" ? args[++i] : arg);
    if (!Number.isInteger(n) || n <= 0) return null;
    if (arg === "--limit") limit = n;
    else ids.push(n);
  }
  if (!ids.length && limit == null) return null;
  return { ...(ids.length ? { ids } : {}), ...(limit != null ? { limit } : {}) };
}
