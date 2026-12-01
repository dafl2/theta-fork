/**
 * OSO-1158 — one-off: fill `uploads.duration_seconds` for the Bunny videos
 * that were already `ready` when drizzle/0110 added the column. Videos that
 * settle after the deploy get it from the webhook or the sweep; this is only
 * the ones before.
 *
 *   DATABASE_URL=… node --experimental-strip-types src/db/video-duration-backfill.ts [--dry-run]
 *
 * Give it the ADMIN url (`DATABASE_ADMIN_URL`), and run it where the backend's
 * own environment is loaded (`VIDEO_HOST=bunny` and the `BUNNY_*` keys): it
 * asks Bunny through the same `bunnyApi()` the sweep uses, one
 * `GET /library/{id}/videos/{guid}` per video, one at a time.
 *
 * Only `host = 'bunny'`, `status = 'ready'` rows whose `duration_seconds` is
 * still NULL are read, and each UPDATE requires it to still be NULL, so a run
 * never overwrites a length the live path wrote and a second run finds nothing
 * left to do. Idempotent. A video Bunny no longer has, reports no length for,
 * or could not be asked about is left NULL and listed; re-run to retry those.
 * Local videos are not touched: their length is only in the bytes.
 */
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import { bunnyApi, type BunnyApi } from "../modules/uploads/bunny.ts";

export interface DurationBackfillResult {
  filled: number[];
  /** Bunny answered 404 for the guid. */
  gone: number[];
  /** Bunny has the video but reports no length (0). */
  unknown: number[];
  /** Bunny could not be asked (network, 5xx). */
  errored: number[];
}

export async function backfillVideoDurations(
  sql: postgres.Sql,
  api: Pick<BunnyApi, "getVideo">,
  { dryRun = false, batch = 200 }: { dryRun?: boolean; batch?: number } = {},
): Promise<DurationBackfillResult> {
  const result: DurationBackfillResult = { filled: [], gone: [], unknown: [], errored: [] };
  // Keyset on id rather than "the next NULL rows": a row that stays NULL
  // (gone, unknown, dry run) must not be read again by the same run.
  let after = 0;
  for (;;) {
    const page = await sql<{ id: number; guid: string }[]>`
      SELECT id::float8 AS id, external_id AS guid
        FROM uploads
       WHERE host = 'bunny' AND status = 'ready'
         AND duration_seconds IS NULL AND external_id IS NOT NULL
         AND id > ${after}
       ORDER BY id
       LIMIT ${batch}`;
    if (page.length === 0) break;
    after = page[page.length - 1]!.id;

    for (const row of page) {
      let video;
      try {
        video = await api.getVideo(row.guid);
      } catch {
        result.errored.push(row.id);
        continue;
      }
      if (video == null) {
        result.gone.push(row.id);
        continue;
      }
      if (video.length == null) {
        result.unknown.push(row.id);
        continue;
      }
      if (!dryRun) {
        const update = await sql`
          UPDATE uploads SET duration_seconds = ${video.length}
           WHERE id = ${row.id} AND duration_seconds IS NULL`;
        if (update.count === 0) continue;
      }
      result.filled.push(row.id);
    }
  }
  return result;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  // A misspelled flag must not fall through to a write.
  if (args.some((a) => a !== "--dry-run")) {
    console.error("usage: video-duration-backfill.ts [--dry-run]");
    process.exit(1);
  }
  const url = process.env["DATABASE_URL"];
  if (!url) throw new Error("DATABASE_URL is not set");
  const sql = postgres(url, { max: 1, onnotice: () => {} });
  try {
    const dryRun = args.includes("--dry-run");
    const r = await backfillVideoDurations(sql, bunnyApi(), { dryRun });
    const list = (ids: number[]) => (ids.length ? ` (${ids.join(",")})` : "");
    console.log(
      `bunny videos: ${dryRun ? "would fill" : "filled"} ${r.filled.length}` +
        `, gone from Bunny ${r.gone.length}${list(r.gone)}` +
        `, no length from Bunny ${r.unknown.length}${list(r.unknown)}` +
        `, Bunny errors ${r.errored.length}${list(r.errored)}`,
    );
    if (r.errored.length > 0) process.exitCode = 1;
  } finally {
    await sql.end();
  }
}
