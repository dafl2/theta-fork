import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, rm, utimes } from "node:fs/promises";
import { request as httpRequest, type ClientRequest } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import sharp from "sharp";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { resetConfig } from "../src/config.ts";
import {
  QUEUES,
  setJobQueue,
  type EnqueueOptions,
  type JobQueue,
  type QueueName,
} from "../src/modules/notifications/queue.ts";
import { bufferOf } from "../src/modules/media/serve.ts";
import {
  keyForUrl,
  QUARANTINE_PREFIX,
  quarantineKey,
  resetUploadStore,
  uploadStore,
} from "../src/modules/uploads/store.ts";
import { runSweepQuarantineJob } from "../src/modules/uploads/transcode.ts";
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
 * `POST /uploads` STREAMS A VIDEO — OSO-1450 stage 1
 *
 * Installed mobile builds send video as multipart whenever `/meta` says
 * `videoHost !== "bunny"`, with the file part BEFORE the `scope` field. At a
 * 4 GB cap the old `toBuffer()` was an OOM, so a video now goes to the store
 * as it arrives, into a quarantine prefix nothing serves, and is moved to its
 * staging key only once the scope is authorized. What this file pins:
 *
 *   * the bytes stored are exactly the bytes sent, hashed on the way, and they
 *     reach the store BEFORE the body has finished arriving (the one thing a
 *     buffering handler cannot do);
 *   * every refusal answers as before and leaves nothing in quarantine;
 *   * two videos from one member stream side by side (no per-member limit,
 *     the owner's call), each to its own staging key;
 *   * everything else is buffered only up to its own class's cap;
 *   * the sweep deletes what a crash left in quarantine, after an hour.
 *
 * The caps are lowered here (video 4 MB, the rest 1 MB) so oversized bodies
 * are cheap.
 */

let app: FastifyInstance;
let root: string;
let port: number;
let owner: SeededUser;
let stranger: SeededUser;
let group: SeededGroup;
let secret: SeededGroup;
const cookies: Record<string, string> = {};
const CLIENT = { "x-theta-client": "theta-test/1.0" };
const BOUNDARY = "----thetaVideoStreamBoundary";

const ENV: Record<string, string> = {
  UPLOADS_DRIVER: "local",
  VIDEO_HOST: "local",
  // Video the largest class, as in prod; images and documents small, so the
  // buffered path's own cap (B1) is cheap to cross.
  UPLOADS_MAX_VIDEO_SIZE_KB: "4096",
  UPLOADS_MAX_IMAGE_SIZE_KB: "1024",
  UPLOADS_MAX_ATTACHMENT_SIZE_KB: "1024",
};
const saved: Record<string, string | undefined> = {};

class RecordingQueue implements JobQueue {
  readonly jobs: { queue: QueueName; data: Record<string, unknown>; options?: EnqueueOptions }[] = [];
  async send(queue: QueueName, data: Record<string, unknown>, options?: EnqueueOptions) {
    this.jobs.push({ queue, data, ...(options ? { options } : {}) });
  }
  async sendMany() {
    /* unused */
  }
}
const queue = new RecordingQueue();

class SilentQueue implements JobQueue {
  async send() {
    /* drops */
  }
  async sendMany() {
    /* drops */
  }
}

/** The multipart body a phone sends: the file part first, `scope` after it. */
function body(file: { filename: string; bytes: Buffer }, scope: unknown) {
  const head = Buffer.from(
    `--${BOUNDARY}\r\n` +
      `Content-Disposition: form-data; name="file"; filename="${file.filename}"\r\n` +
      `Content-Type: video/quicktime\r\n\r\n`,
  );
  const tail = Buffer.from(
    scope === null
      ? `\r\n--${BOUNDARY}--\r\n`
      : `\r\n--${BOUNDARY}\r\n` +
          `Content-Disposition: form-data; name="scope"\r\n\r\n` +
          `${JSON.stringify(scope)}\r\n` +
          `--${BOUNDARY}--\r\n`,
  );
  return { head, tail };
}

function inject(
  user: SeededUser,
  file: { filename: string; bytes: Buffer },
  options: { scope?: unknown; key?: string } = {},
) {
  const { head, tail } = body(
    file,
    options.scope === undefined ? { type: "group", id: group.id } : options.scope,
  );
  return app.inject({
    method: "POST",
    url: "/api/v1/uploads",
    headers: {
      ...CLIENT,
      cookie: cookies[user.id]!,
      "content-type": `multipart/form-data; boundary=${BOUNDARY}`,
      "idempotency-key": options.key ?? randomUUID(),
    },
    payload: Buffer.concat([head, file.bytes, tail]),
  });
}

/**
 * An upload over a real socket that can be HELD: `send(n)` writes the next n
 * bytes of the file in 64 KB chunks, `finish()` writes the rest and the
 * trailing `scope` field and resolves with the answer.
 */
function socketUpload(user: SeededUser, file: { filename: string; bytes: Buffer }) {
  const { head, tail } = body(file, { type: "group", id: group.id });
  let answer!: Promise<{ statusCode: number; json: () => unknown }>;
  let req!: ClientRequest;
  answer = new Promise((resolve, reject) => {
    req = httpRequest(
      {
        host: "127.0.0.1",
        port,
        method: "POST",
        path: "/api/v1/uploads",
        headers: {
          ...CLIENT,
          "content-type": `multipart/form-data; boundary=${BOUNDARY}`,
          "content-length": String(head.length + file.bytes.length + tail.length),
          cookie: cookies[user.id]!,
          "idempotency-key": randomUUID(),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          resolve({ statusCode: res.statusCode ?? 0, json: () => JSON.parse(text) as unknown });
        });
      },
    );
    req.on("error", reject);
  });
  const write = (buf: Buffer) =>
    new Promise<void>((done) => {
      if (req.write(buf)) done();
      else req.once("drain", () => done());
    });
  const pause = () => new Promise<void>((done) => setTimeout(done, 1));
  let at = 0;
  let started = false;
  const send = async (n: number) => {
    if (!started) {
      started = true;
      await write(head);
    }
    const end = Math.min(file.bytes.length, at + n);
    for (; at < end; at += 64 * 1024) {
      await write(file.bytes.subarray(at, Math.min(end, at + 64 * 1024)));
      await pause();
    }
    at = end;
  };
  return {
    send,
    /** The phone loses its signal: the connection drops mid-file. */
    abort() {
      answer.catch(() => {});
      req.destroy();
    },
    async finish() {
      await send(file.bytes.length - at);
      req.end(tail);
      return answer;
    },
  };
}

async function quarantined(): Promise<string[]> {
  return (await uploadStore().list(QUARANTINE_PREFIX)).map((o) => o.key);
}

async function stagedKeyOf(id: number): Promise<string> {
  const [row] = await admin<{ url: string }[]>`SELECT url FROM uploads WHERE id = ${id}`;
  return keyForUrl(row!.url)!;
}

async function waitFor(check: () => Promise<boolean>): Promise<boolean> {
  for (let i = 0; i < 300; i += 1) {
    if (await check()) return true;
    await new Promise((done) => setTimeout(done, 10));
  }
  return false;
}

async function rowCount(user: SeededUser): Promise<number> {
  const [row] = await admin<{ n: number }[]>`
    SELECT count(*)::int AS n FROM uploads WHERE user_id = ${user.id}`;
  return row!.n;
}

/** Something that pretends to be a phone video. Nothing probes it here. */
const clip = (size = 1024 * 1024) => ({ filename: `klip-${uniq("v")}.mov`, bytes: randomBytes(size) });

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "theta-video-stream-"));
  for (const [name, value] of Object.entries({ ...ENV, UPLOADS_LOCAL_ROOT: root })) {
    saved[name] = process.env[name];
    process.env[name] = value;
  }
  resetConfig();
  resetUploadStore();
  app = await buildServer();
  await app.ready();
  await app.listen({ port: 0, host: "127.0.0.1" });
  port = (app.server.address() as AddressInfo).port;

  owner = await createUser({ name: "Filmer" });
  stranger = await createUser({ name: "Udenfor" });
  group = await createGroup({ privacyLevel: "public_group", slug: uniq("film") });
  secret = await createGroup({ privacyLevel: "secret_group", slug: uniq("lukket") });
  await createMembership(owner.id, group.id);
  for (const user of [owner, stranger]) cookies[user.id] = await signIn(user.id);
  setJobQueue(queue);
});

afterAll(async () => {
  setJobQueue(new SilentQueue());
  await app?.close();
  await closeFactories();
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  resetConfig();
  resetUploadStore();
  await rm(root, { recursive: true, force: true });
});

beforeEach(() => {
  queue.jobs.length = 0;
});

describe("POST /uploads streams a video (OSO-1450)", () => {
  it("stages exactly the bytes a phone sent file-first, hashed on the way", async () => {
    const file = clip(1536 * 1024);
    const upload = socketUpload(owner, file);
    const res = await upload.finish();

    expect(res.statusCode).toBe(201);
    const { data } = res.json() as { data: { id: number; status: string; filesize: number } };
    expect(data.status).toBe("processing");
    expect(data.filesize).toBe(file.bytes.byteLength);

    const sha1 = createHash("sha1").update(file.bytes).digest("hex");
    const [row] = await admin<{ sha1: string; url: string }[]>`
      SELECT sha1, url FROM uploads WHERE id = ${data.id}`;
    expect(row!.sha1).toBe(sha1);
    // Per upload: the sha1 plus the quarantine token (review N2).
    expect(row!.url).toMatch(new RegExp(`^/uploads/default/staging/1X/${sha1}-[0-9a-f-]{36}\\.mov$`));
    const staged = await uploadStore().get(keyForUrl(row!.url)!);
    expect((await bufferOf(staged!.body)).equals(file.bytes)).toBe(true);
    expect(await quarantined()).toEqual([]);

    expect(queue.jobs).toEqual([
      expect.objectContaining({ queue: QUEUES.transcode, data: { uploadId: data.id } }),
    ]);
  });

  it("writes to the store while the body is still arriving, and takes a second video alongside", async () => {
    const first = socketUpload(owner, clip(1536 * 1024));
    await first.send(512 * 1024);

    // A buffering handler holds these bytes in memory until the body ends;
    // a streaming one has already handed them to the store.
    expect(await waitFor(async () => (await quarantined()).length === 1)).toBe(true);

    // No per-member limit (the owner's call, 2026-11-06): the apps upload the
    // files a member picks in parallel, and a second video streams alongside.
    expect((await inject(owner, clip(64 * 1024))).statusCode).toBe(201);
    // An image is not held up by a video either.
    const png = await sharp({
      create: { width: 4, height: 4, channels: 3, background: { r: 1, g: 2, b: 3 } },
    })
      .png()
      .toBuffer();
    expect((await inject(owner, { filename: "foto.png", bytes: png })).statusCode).toBe(201);

    const done = await first.finish();
    expect(done.statusCode).toBe(201);
    expect(await quarantined()).toEqual([]);
  });

  it("gives the same clip sent twice two staging objects, so one job cannot take the other's", async () => {
    const file = clip(64 * 1024);
    const a = await inject(owner, file);
    const b = await inject(owner, file);
    const keyA = await stagedKeyOf((a.json() as { data: { id: number } }).data.id);
    const keyB = await stagedKeyOf((b.json() as { data: { id: number } }).data.id);
    expect(keyA).not.toBe(keyB);
    // What a finished job does to its own: the other one is still there.
    await uploadStore().delete(keyA);
    expect(await uploadStore().exists(keyB)).toBe(true);
  });

  it("answers 413 when busboy cuts a streamed video at the cap, over a real socket, and keeps nothing", async () => {
    const before = await rowCount(owner);
    const res = await socketUpload(owner, clip(4096 * 1024 + 1)).finish();
    expect(res.statusCode).toBe(413);
    expect((res.json() as { error: { message: string } }).error.message).toContain("4 MB");
    expect(await quarantined()).toEqual([]);
    expect(await rowCount(owner)).toBe(before);
    expect(queue.jobs).toEqual([]);
  });

  it("buffers anything else only up to its own cap, not the video cap (review B1)", async () => {
    // A 2 MB "document": under the 4 MB video cap busboy enforces, over the
    // 1 MB the buffered classes allow. The body is built before the spy.
    const { head, tail } = body(
      { filename: "rapport.pdf", bytes: Buffer.alloc(0) },
      { type: "group", id: group.id },
    );
    const payload = Buffer.concat([head, randomBytes(2048 * 1024), tail]);
    const concat = vi.spyOn(Buffer, "concat");
    try {
      const res = await app.inject({
        method: "POST",
        url: "/api/v1/uploads",
        headers: {
          ...CLIENT,
          cookie: cookies[owner.id]!,
          "content-type": `multipart/form-data; boundary=${BOUNDARY}`,
          "idempotency-key": randomUUID(),
        },
        payload,
      });
      expect(res.statusCode).toBe(413);
      expect((res.json() as { error: { message: string } }).error.message).toContain("1 MB");
      // Nothing near the whole file was ever held in one buffer.
      const largest = Math.max(0, ...concat.mock.results.map((r) => (r.value as Buffer).byteLength));
      expect(largest).toBeLessThan(1100 * 1024);
    } finally {
      concat.mockRestore();
    }
  });

  it("cleans up after a phone that loses its signal mid-video", async () => {
    const before = await rowCount(owner);
    const upload = socketUpload(owner, clip(1536 * 1024));
    await upload.send(512 * 1024);
    expect(await waitFor(async () => (await quarantined()).length === 1)).toBe(true);
    upload.abort();
    expect(await waitFor(async () => (await quarantined()).length === 0)).toBe(true);
    expect(await rowCount(owner)).toBe(before);
    expect((await inject(owner, clip(64 * 1024))).statusCode).toBe(201);
  });

  it("answers 403 for a scope the member may not write to, and deletes the bytes", async () => {
    const res = await inject(stranger, clip(64 * 1024), {
      scope: { type: "group", id: secret.id },
    });
    expect(res.statusCode).toBe(403);
    expect(await quarantined()).toEqual([]);
    expect(await rowCount(stranger)).toBe(0);
  });

  it("answers 422 for a missing scope and for an empty file, as before", async () => {
    const noScope = await inject(owner, clip(64 * 1024), { scope: null });
    expect(noScope.statusCode).toBe(422);
    expect((noScope.json() as { error: { fields: { path: string }[] } }).error.fields[0]!.path).toBe(
      "scope",
    );
    const empty = await inject(owner, { filename: "tom.mov", bytes: Buffer.alloc(0) });
    expect(empty.statusCode).toBe(422);
    expect(await quarantined()).toEqual([]);
  });

  it("replays the same request under the same key, and stages nothing twice", async () => {
    const file = clip(64 * 1024);
    const key = randomUUID();
    const first = await inject(owner, file, { key });
    const staging = await stagedKeyOf((first.json() as { data: { id: number } }).data.id);
    // What the job does on success: the staging object moves on.
    await uploadStore().delete(staging);

    const again = await inject(owner, file, { key });
    expect(again.statusCode).toBe(201);
    expect((again.json() as { meta: { idempotentReplay?: boolean } }).meta.idempotentReplay).toBe(true);
    expect((again.json() as { data: { id: number } }).data.id).toBe(
      (first.json() as { data: { id: number } }).data.id,
    );
    // Answered from the record: the bytes were not written back to staging.
    expect(await uploadStore().exists(staging)).toBe(false);
    expect(await quarantined()).toEqual([]);

    // A different file under the same key is still a 409 (D13).
    expect((await inject(owner, clip(64 * 1024), { key })).statusCode).toBe(409);
  });
});

describe("when the store fails under a streamed video", () => {
  it("answers 500, not the client's 400, and the next upload works", async () => {
    const store = uploadStore();
    const original = store.putStream.bind(store);
    store.putStream = async (_key, body) => {
      body.destroy();
      throw new Error("rgw down");
    };
    try {
      const res = await inject(owner, clip(256 * 1024));
      expect(res.statusCode).toBe(500);
    } finally {
      store.putStream = original;
    }
    expect((await inject(owner, clip(64 * 1024))).statusCode).toBe(201);
  });
});

describe("the quarantine sweep", () => {
  it("deletes what a crash left after an hour, and leaves an upload in flight alone", async () => {
    const store = uploadStore();
    const stale = quarantineKey(randomUUID(), "mov");
    const fresh = quarantineKey(randomUUID(), "mov");
    await store.put(stale, Buffer.from("left behind"), null);
    await store.put(fresh, Buffer.from("still arriving"), null);
    const twoHoursAgo = new Date(Date.now() - 2 * 3600 * 1000);
    await utimes(join(root, stale), twoHoursAgo, twoHoursAgo);

    expect(await runSweepQuarantineJob()).toEqual({ deleted: 1 });
    expect(await store.exists(stale)).toBe(false);
    expect(await store.exists(fresh)).toBe(true);
    await store.delete(fresh);
  });
});
