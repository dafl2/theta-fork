import { EventEmitter } from "node:events";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { resetConfig } from "../src/config.ts";
import { ANONYMOUS, uploadsRepo, withData } from "../src/data/index.ts";
import { registry, setBunnyLeftSource } from "../src/lib/metrics.ts";
import { bufferOf } from "../src/modules/media/serve.ts";
import { QUEUES, RecordingQueue, setJobQueue } from "../src/modules/notifications/queue.ts";
import { setBunnyApi, type BunnyApi } from "../src/modules/uploads/bunny.ts";
import {
  bunnyMigrationStatus,
  enqueueBunnyMigration,
  MIGRATION_EXPIRE_SECONDS,
  MIGRATION_THREADS,
  parseEnqueueArgs,
  runBunnyMigrationJob,
} from "../src/modules/uploads/bunny-migration.ts";
import { originalKey, posterKey, sourceKey, uploadStore } from "../src/modules/uploads/store.ts";
import {
  ffmpegTools,
  TranscodeKilled,
  TranscodeRefused,
  TranscodeTimedOut,
  type MediaTools,
  type VideoProbe,
} from "../src/modules/uploads/transcode.ts";
import { buildServer } from "../src/server.ts";
import {
  admin,
  closeFactories,
  createGroup,
  createMembership,
  createUser,
  uniq,
  type SeededGroup,
  type SeededUser,
} from "./factories.ts";
import { signIn } from "./groups-factories.ts";

/**
 * ffmpeg and ffprobe, faked at `spawn`, for the ONE test that runs the job's
 * default tools: it must hand ffmpeg `MIGRATION_THREADS`, whatever
 * `TRANSCODE_THREADS` says. Every other binary is the real spawn.
 */
const spawned = vi.hoisted(() => [] as { bin: string; args: string[] }[]);
/** How the next fake ffmpeg encode ends: normally, by a signal, out of disk, or refused. */
const ffmpegEnd = vi.hoisted(() => ({ next: "ok" as "ok" | "signal" | "enospc" | "refused" }));
vi.mock("node:child_process", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:child_process")>();
  const { writeFileSync } = await import("node:fs");
  const fake = (bin: string, args: string[]) => {
    spawned.push({ bin, args });
    const child = Object.assign(new EventEmitter(), {
      stdout: new EventEmitter(),
      stderr: new EventEmitter(),
      pid: undefined,
      kill: () => true,
    });
    setImmediate(() => {
      if (bin === "ffprobe") {
        const output = args[args.length - 1]!.endsWith("output.mp4");
        child.stdout.emit(
          "data",
          Buffer.from(
            JSON.stringify({
              format: { format_name: "mov,mp4", duration: "10.0" },
              streams: [
                { codec_type: "video", codec_name: output ? "h264" : "hevc", profile: "Main",
                  pix_fmt: "yuv420p", width: 1080, height: 1920 },
              ],
            }),
          ),
        );
      } else if (args.includes("libx264") && ffmpegEnd.next !== "ok") {
        const end = ffmpegEnd.next;
        ffmpegEnd.next = "ok";
        if (end === "signal") return child.emit("close", null, "SIGKILL");
        child.stderr.emit(
          "data",
          Buffer.from(end === "enospc" ? "av_interleaved_write_frame(): No space left on device" : "Invalid data found"),
        );
        return child.emit("close", 1, null);
      } else {
        writeFileSync(args[args.length - 1]!, "fake ffmpeg output");
      }
      child.emit("close", 0, null);
    });
    return child;
  };
  return {
    ...real,
    spawn: ((bin: string, args: string[], opts: object) =>
      bin === "ffmpeg" || bin === "ffprobe" ? fake(bin, args) : real.spawn(bin, args, opts)) as typeof real.spawn,
  };
});

/**
 * THE BUNNY MIGRATION — OSO-1450 stage 4
 *
 * Bunny's two edges are faked the way the other Bunny tests fake them: the API
 * (`deleteVideo`) through `setBunnyApi`, the CDN (the original and the MP4
 * rungs) at `global.fetch`. ffmpeg is a `MediaTools` stub, as in
 * transcode.test.ts. What is pinned is the part that can lose a video: a row
 * is never deleted on Bunny before our copy is committed, never when neither
 * source could be had, and every crash point re-runs to the same end.
 */

const CDN_HOST = "vz-test.b-cdn.net";
const CLIENT = { "x-theta-client": "theta-test/1.0" };

let app: FastifyInstance;
let owner: SeededUser;
let group: SeededGroup;
let ownerCookie: string;
const queue = new RecordingQueue();

/** The CDN: `${guid}/${file}` → bytes, an HTTP status, or a stream that dies half way. */
const cdn = new Map<string, Buffer | number | "dies">();
const fetched: string[] = [];

class StubBunny implements BunnyApi {
  deleted: string[] = [];
  failNextDelete = false;
  async createVideo(): Promise<{ guid: string }> {
    throw new Error("not in this file");
  }
  async getVideo() {
    return null;
  }
  async deleteVideo(guid: string): Promise<boolean> {
    if (this.failNextDelete) {
      this.failNextDelete = false;
      throw new Error("the pod died here");
    }
    // Like Bunny: a second delete of the same video is a 404, `false`.
    if (this.deleted.includes(guid)) return false;
    this.deleted.push(guid);
    return true;
  }
}
let bunny = new StubBunny();

const PRODUCED: VideoProbe = {
  container: ["mov", "mp4"],
  videoCodec: "h264",
  videoProfile: "High",
  pixelFormat: "yuv420p",
  audioCodec: "aac",
  width: 1080,
  height: 1920,
  duration: 41.6,
};

/** Run inside the stubbed encode: what "meanwhile" does in the race tests. */
let duringEncode: (() => Promise<void>) | null = null;

/** ffmpeg, stubbed: a source starting `bad` is refused, `slow` times out, the MP4 names its source. */
const tools: MediaTools = {
  async probe(path) {
    if (path.endsWith("output.mp4")) return PRODUCED;
    const bytes = await readFile(path);
    if (bytes.toString().startsWith("bad")) throw new TranscodeRefused("ffprobe could not read it");
    return { ...PRODUCED, videoCodec: "hevc" };
  },
  async transcode(input, output) {
    await duringEncode?.();
    if ((await readFile(input)).toString().startsWith("slow")) {
      throw new TranscodeTimedOut("ffmpeg did not finish within 2700s");
    }
    await writeFile(output, Buffer.concat([Buffer.from("mp4 of "), await readFile(input)]));
  },
  async poster(_input, output) {
    await writeFile(output, Buffer.from("jpeg"));
  },
};

const mp4Of = (source: Buffer) => Buffer.concat([Buffer.from("mp4 of "), source]);
const sha1 = (b: Buffer) => createHash("sha1").update(b).digest("hex");

beforeAll(async () => {
  process.env.VIDEO_HOST = "local";
  process.env.BUNNY_LIBRARY_ID = "748221";
  process.env.BUNNY_STREAM_API_KEY = "stream-key";
  process.env.BUNNY_READONLY_API_KEY = "readonly-key";
  process.env.BUNNY_CDN_HOST = CDN_HOST;
  process.env.BUNNY_TOKEN_KEY = "token-key";
  resetConfig();

  vi.stubGlobal("fetch", async (input: string | URL) => {
    const url = new URL(typeof input === "string" ? input : input.toString());
    if (url.host !== CDN_HOST) throw new Error(`unexpected fetch: ${url}`);
    expect(url.searchParams.get("token")).toBeTruthy();
    const path = url.pathname.slice(1);
    fetched.push(path);
    const body = cdn.get(path);
    if (body == null) return new Response("nope", { status: 404 });
    if (typeof body === "number") return new Response("refused", { status: body });
    if (body === "dies") {
      const stream = new ReadableStream<Uint8Array>({
        start(c) {
          c.enqueue(Buffer.from("half a vid"));
          c.error(new Error("connection reset"));
        },
      });
      return new Response(stream, { status: 200 });
    }
    return new Response(body, { status: 200 });
  });

  setJobQueue(queue);
  app = await buildServer();
  owner = await createUser({ name: "Tegner" });
  group = await createGroup({ privacyLevel: "public_group", slug: uniq("mig") });
  await createMembership(owner.id, group.id);
  ownerCookie = await signIn(owner.id);
});

beforeEach(() => {
  bunny = new StubBunny();
  setBunnyApi(bunny);
  cdn.clear();
  fetched.length = 0;
  duringEncode = null;
});

afterAll(async () => {
  vi.unstubAllGlobals();
  setBunnyApi(null);
  setBunnyLeftSource(undefined);
  await app.close();
  await closeFactories();
  for (const k of [
    "VIDEO_HOST", "BUNNY_LIBRARY_ID", "BUNNY_STREAM_API_KEY",
    "BUNNY_READONLY_API_KEY", "BUNNY_CDN_HOST", "BUNNY_TOKEN_KEY",
  ]) delete process.env[k];
  resetConfig();
});

/** A bunny row as `POST /uploads/video` left it, attached to a published post when ready. */
async function seedBunny(
  status: "ready" | "failed" | "processing",
  guid = uniq("guid"),
  { post = status === "ready" }: { post?: boolean } = {},
) {
  const rows = await admin<{ id: string }[]>`
    INSERT INTO uploads
      (user_id, sha1, original_filename, url, extension, content_type,
       filesize, width, height, scope_type, scope_id, status, host, external_id)
    VALUES
      (${owner.id}, ${uniq("fingerprint")}, 'v.mov', ${`bunny://${guid}`}, 'mov',
       'video/quicktime', 1024, 1080, 1920, 'group', ${group.id}, ${status},
       'bunny', ${guid})
    RETURNING id`;
  const id = Number(rows[0]!.id);
  let postId: number | null = null;
  if (post) {
    const res = await app.inject({
      method: "POST",
      url: `/api/v1/groups/${group.slug}/posts`,
      headers: { ...CLIENT, cookie: ownerCookie, "idempotency-key": uniq("key") },
      payload: { bodyMarkdown: "video", attachments: [{ uploadId: id }] },
    });
    expect(res.statusCode).toBe(201);
    postId = res.json().data.id as number;
  }
  queue.clear();
  return { id, guid, postId };
}

async function rowOf(id: number) {
  const rows = await admin<
    {
      host: string;
      external_id: string | null;
      status: string;
      sha1: string;
      url: string;
      extension: string;
      filesize: string;
      width: number;
      height: number;
      duration_seconds: number | null;
    }[]
  >`SELECT host, external_id, status, sha1, url, extension, filesize, width, height,
           duration_seconds FROM uploads WHERE id = ${id}`;
  return rows[0];
}

const run = (seed: { id: number; guid: string }) =>
  runBunnyMigrationJob({ uploadId: seed.id, guid: seed.guid }, tools);

describe("a ready row", () => {
  it("is moved to our storage, then deleted on Bunny, and plays from us", async () => {
    const seed = await seedBunny("ready");
    const original = Buffer.from(`the member's original ${seed.guid}`);
    cdn.set(`${seed.guid}/original`, original);

    const result = await run(seed);

    expect(result).toMatchObject({ outcome: "migrated", source: "original", bunnyDeleted: true });
    const mp4 = mp4Of(original);
    const row = await rowOf(seed.id);
    expect(row).toMatchObject({
      host: "local",
      external_id: null,
      status: "ready",
      sha1: sha1(mp4),
      url: `/uploads/${originalKey(sha1(mp4), "mp4")}`,
      extension: "mp4",
      width: 1080,
      height: 1920,
      duration_seconds: 42,
    });
    expect(Number(row!.filesize)).toBe(mp4.byteLength);
    expect(bunny.deleted).toEqual([seed.guid]);
    // The original is kept, and the poster is there.
    const kept = await uploadStore().get(sourceKey(seed.id));
    expect((await bufferOf(kept!.body)).equals(original)).toBe(true);
    expect(await uploadStore().exists(posterKey(sha1(mp4)))).toBe(true);
    // Nothing published or notified: the post already was.
    expect(queue.jobs).toEqual([]);

    // The post now serves our MP4 and poster, with no HLS.
    const res = await app.inject({
      method: "GET",
      url: `/api/v1/posts/${seed.postId}`,
      headers: { ...CLIENT, cookie: ownerCookie },
    });
    const att = res.json().data.attachments[0];
    expect(att.hlsUrl).toBeNull();
    expect(att.url).toContain(`/api/v1/media/${seed.id}/full`);
    expect(att.posterUrl).toContain(`/api/v1/media/${seed.id}/poster`);
    expect(att.posterUrl).not.toContain("poster.jpg");
    expect(att.durationSeconds).toBe(42);
    const video = await app.inject({ method: "GET", url: att.url });
    expect(video.statusCode).toBe(200);
    expect(video.rawPayload.equals(mp4)).toBe(true);
    expect((await app.inject({ method: "GET", url: att.posterUrl })).statusCode).toBe(200);
  });

  it("falls back to the highest MP4 rendition when the original is missing", async () => {
    const seed = await seedBunny("ready");
    const rung = Buffer.from(`bunny's 720p ${seed.guid}`);
    cdn.set(`${seed.guid}/play_720p.mp4`, rung);

    const result = await run(seed);

    expect(result).toMatchObject({ outcome: "migrated", source: "play_720p.mp4", bunnyDeleted: true });
    expect(fetched).toEqual([
      `${seed.guid}/original`,
      `${seed.guid}/play_1080p.mp4`,
      `${seed.guid}/play_720p.mp4`,
    ]);
    expect((await rowOf(seed.id))!.sha1).toBe(sha1(mp4Of(rung)));
    // The rendition is the kept original now.
    const kept = await uploadStore().get(sourceKey(seed.id));
    expect((await bufferOf(kept!.body)).equals(rung)).toBe(true);
  });

  it("falls back to the MP4 when the pipeline refuses the original", async () => {
    const seed = await seedBunny("ready");
    cdn.set(`${seed.guid}/original`, Buffer.from("bad original"));
    const rung = Buffer.from(`bunny's 1080p ${seed.guid}`);
    cdn.set(`${seed.guid}/play_1080p.mp4`, rung);

    expect(await run(seed)).toMatchObject({ outcome: "migrated", source: "play_1080p.mp4" });
    expect((await rowOf(seed.id))!.host).toBe("local");
  });

  it("stays on Bunny, undeleted, when neither the original nor an MP4 will do", async () => {
    const seed = await seedBunny("ready");
    cdn.set(`${seed.guid}/original`, Buffer.from("bad original"));
    cdn.set(`${seed.guid}/play_360p.mp4`, Buffer.from("bad rendition too"));

    const result = await run(seed);

    expect(result.outcome).toBe("stuck");
    expect(result.bunnyDeleted).toBe(false);
    expect(result.reason).toContain("original: ffprobe could not read it");
    expect(result.reason).toContain("play_360p.mp4: ffprobe could not read it");
    expect(await rowOf(seed.id)).toMatchObject({ host: "bunny", external_id: seed.guid, status: "ready" });
    expect(bunny.deleted).toEqual([]);
  });

  it("stays on Bunny when nothing at all is on the CDN", async () => {
    const seed = await seedBunny("ready");
    const result = await run(seed);
    expect(result).toMatchObject({ outcome: "stuck", bunnyDeleted: false });
    expect(result.reason).toContain("no MP4 rendition");
    expect((await rowOf(seed.id))!.host).toBe("bunny");
    expect(bunny.deleted).toEqual([]);
  });
});

describe("a failed row", () => {
  it("becomes a local failed row with no bytes, and is deleted on Bunny", async () => {
    const seed = await seedBunny("failed");
    const result = await run(seed);
    expect(result).toMatchObject({ outcome: "failed-row", bunnyDeleted: true });
    expect(await rowOf(seed.id)).toMatchObject({ host: "local", external_id: null, status: "failed" });
    expect(fetched).toEqual([]);
    expect(await uploadStore().exists(sourceKey(seed.id))).toBe(false);
    expect(bunny.deleted).toEqual([seed.guid]);
    expect(queue.jobs).toEqual([]);
  });
});

describe("a processing row", () => {
  it("is left to Bunny and the sweep, and reported as waiting", async () => {
    const seed = await seedBunny("processing");
    expect(await run(seed)).toMatchObject({ outcome: "waiting", bunnyDeleted: false });
    expect(await rowOf(seed.id)).toMatchObject({ host: "bunny", status: "processing" });
    expect(fetched).toEqual([]);
    expect(bunny.deleted).toEqual([]);
  });
});

describe("crashes and re-runs", () => {
  it("a crash between the commit and the Bunny delete is finished by the retry", async () => {
    const seed = await seedBunny("ready");
    cdn.set(`${seed.guid}/original`, Buffer.from(`orig ${seed.guid}`));
    bunny.failNextDelete = true;

    await expect(run(seed)).rejects.toThrow("the pod died here");
    expect((await rowOf(seed.id))!.host).toBe("local");
    expect(bunny.deleted).toEqual([]);

    fetched.length = 0;
    expect(await run(seed)).toMatchObject({ outcome: "already-moved", bunnyDeleted: true });
    expect(bunny.deleted).toEqual([seed.guid]);
    // Nothing downloaded or encoded again.
    expect(fetched).toEqual([]);
  });

  it("a crash mid-download touches nothing, and the retry migrates", async () => {
    const seed = await seedBunny("ready");
    cdn.set(`${seed.guid}/original`, "dies");
    await expect(run(seed)).rejects.toThrow();
    expect(await rowOf(seed.id)).toMatchObject({ host: "bunny", external_id: seed.guid });
    expect(bunny.deleted).toEqual([]);

    cdn.set(`${seed.guid}/original`, Buffer.from(`orig ${seed.guid}`));
    expect(await run(seed)).toMatchObject({ outcome: "migrated", bunnyDeleted: true });
  });

  it("a re-run after success changes nothing and enqueues nothing", async () => {
    const seed = await seedBunny("ready");
    cdn.set(`${seed.guid}/original`, Buffer.from(`orig ${seed.guid}`));
    await run(seed);
    const before = await rowOf(seed.id);

    fetched.length = 0;
    const again = await run(seed);
    // Honest: Bunny answered 404, so this run deleted nothing (review N3).
    expect(again).toMatchObject({ outcome: "already-moved", bunnyDeleted: false });
    expect(await rowOf(seed.id)).toEqual(before);
    expect(fetched).toEqual([]);

    queue.clear();
    await enqueueBunnyMigration();
    expect(queue.for(QUEUES.bunnyMigration).map((d) => d.uploadId)).not.toContain(seed.id);
  });

  it("keeps a guid two rows share on Bunny until the last of them has moved", async () => {
    const first = await seedBunny("ready");
    const second = await seedBunny("ready", first.guid);
    cdn.set(`${first.guid}/original`, Buffer.from(`orig ${first.guid}`));

    expect(await run(first)).toMatchObject({ outcome: "migrated", bunnyDeleted: false });
    expect(bunny.deleted).toEqual([]);
    expect(await run(second)).toMatchObject({ outcome: "migrated", bunnyDeleted: true });
    expect(bunny.deleted).toEqual([first.guid]);
  });
});

describe("the operator half", () => {
  it("enqueues ready and failed rows with their guid, and counts processing ones as waiting", async () => {
    // The rows earlier tests left on Bunny, out of the way.
    await admin`UPDATE uploads SET host = 'local', external_id = NULL WHERE host = 'bunny'`;
    const ready = await seedBunny("ready");
    const failed = await seedBunny("failed");
    const processing = await seedBunny("processing");

    const { sent, waiting } = await enqueueBunnyMigration();

    expect(sent).toEqual([ready.id, failed.id]);
    expect(waiting).toEqual([processing.id]);
    const jobs = queue.jobs.filter((j) => j.queue === QUEUES.bunnyMigration);
    expect(jobs.map((j) => j.data)).toEqual([
      { uploadId: ready.id, guid: ready.guid },
      { uploadId: failed.id, guid: failed.guid },
    ]);
    expect(jobs[0]!.options).toMatchObject({
      expireInSeconds: MIGRATION_EXPIRE_SECONDS,
      // One pending job per row, on an `exclusive` queue (review N1; the
      // pg-boss half is in job-pool.test.ts).
      singletonKey: String(ready.id),
    });

    expect(await bunnyMigrationStatus()).toEqual({
      ready: [ready.id],
      failed: [failed.id],
      processing: [processing.id],
      reaping: [],
    });
  });

  it("reports the rows left per status on the gauge, zeros included", async () => {
    // The rows earlier tests left on Bunny, out of the way.
    await admin`UPDATE uploads SET host = 'local', external_id = NULL WHERE host = 'bunny'`;
    await seedBunny("ready");
    await seedBunny("ready");
    setBunnyLeftSource(() => withData(ANONYMOUS, (ctx) => uploadsRepo.bunnyRowsLeft(ctx)));
    const metrics = await registry.metrics();
    expect(metrics).toContain('theta_bunny_videos_left{status="ready"} 2');
    expect(metrics).toContain('theta_bunny_videos_left{status="processing"} 0');
    expect(metrics).toContain('theta_bunny_videos_left{status="failed"} 0');
  });
});

describe("review round 1 (#897)", () => {
  it("S1: a 403 on the original is not 'missing': it throws, and nothing falls back", async () => {
    const seed = await seedBunny("ready");
    cdn.set(`${seed.guid}/original`, 403);
    cdn.set(`${seed.guid}/play_1080p.mp4`, Buffer.from("a rung that must not be used"));

    await expect(run(seed)).rejects.toThrow("403");
    expect(fetched).toEqual([`${seed.guid}/original`]);
    expect(await rowOf(seed.id)).toMatchObject({ host: "bunny", external_id: seed.guid });
    expect(bunny.deleted).toEqual([]);
  });

  it("S3: an ffmpeg timeout is stuck, never the MP4 fallback and never a delete", async () => {
    const seed = await seedBunny("ready");
    cdn.set(`${seed.guid}/original`, Buffer.from("slow, long 4K clip"));
    cdn.set(`${seed.guid}/play_1080p.mp4`, Buffer.from("a rung that must not be used"));

    const result = await run(seed);

    expect(result).toMatchObject({ outcome: "stuck", bunnyDeleted: false });
    expect(result.reason).toContain("original: ffmpeg did not finish");
    expect(fetched).toEqual([`${seed.guid}/original`]);
    expect((await rowOf(seed.id))!.host).toBe("bunny");
    expect(bunny.deleted).toEqual([]);
  });

  it("S4: rows the reaper has stamped are left to it, and listed", async () => {
    await admin`UPDATE uploads SET host = 'local', external_id = NULL WHERE host = 'bunny'`;
    const stamped = await seedBunny("failed");
    await admin`UPDATE uploads SET reap_after = now() + interval '30 days' WHERE id = ${stamped.id}`;

    const { sent, reaping } = await enqueueBunnyMigration();

    expect(sent).toEqual([]);
    expect(reaping).toEqual([stamped.id]);
    expect((await bunnyMigrationStatus()).reaping).toEqual([stamped.id]);
  });

  it("S4: a row stamped for the reaper while we encode is not moved, not deleted, and our copies go", async () => {
    const seed = await seedBunny("ready", uniq("guid"), { post: false });
    const original = Buffer.from(`orig ${seed.guid}`);
    cdn.set(`${seed.guid}/original`, original);
    duringEncode = async () => {
      await admin`UPDATE uploads SET reap_after = now() + interval '30 days' WHERE id = ${seed.id}`;
    };

    const result = await run(seed);

    expect(result).toMatchObject({ outcome: "lost-race", bunnyDeleted: false });
    expect(await rowOf(seed.id)).toMatchObject({ host: "bunny", external_id: seed.guid });
    expect(bunny.deleted).toEqual([]);
    const mp4 = sha1(mp4Of(original));
    expect(await uploadStore().exists(sourceKey(seed.id))).toBe(false);
    expect(await uploadStore().exists(originalKey(mp4, "mp4"))).toBe(false);
    expect(await uploadStore().exists(posterKey(mp4))).toBe(false);
  });

  it("N7: won=false — a row deleted while we encode leaves none of our copies behind", async () => {
    const seed = await seedBunny("ready", uniq("guid"), { post: false });
    const original = Buffer.from(`orig ${seed.guid}`);
    cdn.set(`${seed.guid}/original`, original);
    duringEncode = async () => {
      await admin`DELETE FROM uploads WHERE id = ${seed.id}`;
    };

    const result = await run(seed);

    expect(result.outcome).toBe("lost-race");
    const mp4 = sha1(mp4Of(original));
    expect(await uploadStore().exists(sourceKey(seed.id))).toBe(false);
    expect(await uploadStore().exists(originalKey(mp4, "mp4"))).toBe(false);
    expect(await uploadStore().exists(posterKey(mp4))).toBe(false);
  });

  it("N7: won=false because another run moved the row keeps its copies", async () => {
    const seed = await seedBunny("ready");
    const original = Buffer.from(`orig ${seed.guid}`);
    cdn.set(`${seed.guid}/original`, original);
    await run(seed);
    // A second run that read the row while it was still on Bunny.
    const stale = { ...seed };
    await admin`UPDATE uploads SET host = 'bunny', external_id = ${seed.guid} WHERE id = ${seed.id}`;
    duringEncode = async () => {
      await admin`UPDATE uploads SET host = 'local', external_id = NULL WHERE id = ${seed.id}`;
    };

    const result = await run(stale);

    expect(result.outcome).toBe("lost-race");
    const mp4 = sha1(mp4Of(original));
    expect(await uploadStore().exists(sourceKey(seed.id))).toBe(true);
    expect(await uploadStore().exists(originalKey(mp4, "mp4"))).toBe(true);
  });

  it("N7: the job's own tools hand ffmpeg MIGRATION_THREADS", async () => {
    expect(MIGRATION_THREADS).toBe(2);
    const seed = await seedBunny("ready");
    cdn.set(`${seed.guid}/original`, Buffer.from(`orig ${seed.guid}`));
    spawned.length = 0;

    expect(await runBunnyMigrationJob({ uploadId: seed.id, guid: seed.guid })).toMatchObject({
      outcome: "migrated",
    });

    const encode = spawned.find((c) => c.bin === "ffmpeg" && c.args.includes("libx264"));
    expect(encode, JSON.stringify(spawned)).toBeDefined();
    const threads = encode!.args.flatMap((a, i) =>
      a === "-threads" || a === "-filter_threads" ? [encode!.args[i + 1]] : [],
    );
    expect(threads).toEqual(["2", "2", "2"]);
  });

  it("B1: enqueue takes the canary's ids, and a limit", async () => {
    await admin`UPDATE uploads SET host = 'local', external_id = NULL WHERE host = 'bunny'`;
    const a = await seedBunny("ready");
    const b = await seedBunny("ready");
    const c = await seedBunny("failed");

    expect((await enqueueBunnyMigration({ ids: [b.id] })).sent).toEqual([b.id]);
    expect((await enqueueBunnyMigration({ limit: 2 })).sent).toEqual([a.id, b.id]);
    expect((await enqueueBunnyMigration({ ids: [a.id, c.id], limit: 1 })).sent).toEqual([a.id]);

    expect(parseEnqueueArgs(["123", "456"])).toEqual({ ids: [123, 456] });
    expect(parseEnqueueArgs(["--limit", "5"])).toEqual({ limit: 5 });
    // Round 2, S1: "everything" is said out loud; an unset $ID is usage, not the library.
    expect(parseEnqueueArgs([])).toBeNull();
    expect(parseEnqueueArgs([""])).toBeNull();
    expect(parseEnqueueArgs(["--all"])).toEqual({});
    expect(parseEnqueueArgs(["--all", "5"])).toBeNull();
    expect(parseEnqueueArgs(["--limit", "2", "7"])).toEqual({ ids: [7], limit: 2 });
    expect(parseEnqueueArgs(["--limit"])).toBeNull();
    expect(parseEnqueueArgs(["abc"])).toBeNull();
    expect(parseEnqueueArgs(["0"])).toBeNull();
  });
});

describe("review round 2 (#897)", () => {
  const PROBE: VideoProbe = { ...PRODUCED, videoCodec: "hevc" };

  it("L1: ffmpeg killed by a signal or out of disk is TranscodeKilled, still a refusal for members", async () => {
    const tools = ffmpegTools(MIGRATION_THREADS);
    for (const end of ["signal", "enospc"] as const) {
      ffmpegEnd.next = end;
      const err = await tools.transcode("in.mov", "out.mp4", "encode", PROBE).catch((e: unknown) => e);
      expect(err, end).toBeInstanceOf(TranscodeKilled);
      // The member's path reads it exactly as before (`refuse`).
      expect(err, end).toBeInstanceOf(TranscodeRefused);
    }
    ffmpegEnd.next = "refused";
    const refused = await tools.transcode("in.mov", "out.mp4", "encode", PROBE).catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(TranscodeRefused);
    expect(refused).not.toBeInstanceOf(TranscodeKilled);
  });

  it("L1: a killed encode of the original is stuck: no fallback, no delete", async () => {
    const seed = await seedBunny("ready");
    cdn.set(`${seed.guid}/original`, Buffer.from(`orig ${seed.guid}`));
    cdn.set(`${seed.guid}/play_1080p.mp4`, Buffer.from("a rung that must not be used"));
    ffmpegEnd.next = "signal";

    const result = await runBunnyMigrationJob({ uploadId: seed.id, guid: seed.guid });

    expect(result).toMatchObject({ outcome: "stuck", bunnyDeleted: false });
    expect(result.reason).toContain("SIGKILL");
    expect(fetched).toEqual([`${seed.guid}/original`]);
    expect((await rowOf(seed.id))!.host).toBe("bunny");
    expect(bunny.deleted).toEqual([]);
  });

  it("N-a: a row whose send pg-boss dropped as a duplicate is not counted as sent", async () => {
    await admin`UPDATE uploads SET host = 'local', external_id = NULL WHERE host = 'bunny'`;
    await seedBunny("ready");
    setJobQueue({ send: async () => false, sendMany: async () => {} });
    try {
      expect((await enqueueBunnyMigration({})).sent).toEqual([]);
    } finally {
      setJobQueue(queue);
    }
  });
});
