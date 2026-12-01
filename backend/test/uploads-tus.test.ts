import { randomBytes, randomUUID } from "node:crypto";
import { createServer, request as httpRequest, type Server } from "node:http";
import { mkdtemp, rename, rm, stat, writeFile } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { resetConfig } from "../src/config.ts";
import { buildServer } from "../src/server.ts";
import { RecordingQueue, setJobQueue } from "../src/modules/notifications/queue.ts";
import { platformMeta } from "../src/routes/v1/meta.ts";
import { keyForUrl, resetUploadStore, uploadStore } from "../src/modules/uploads/store.ts";
import { runReapStuckUploadsJob } from "../src/modules/uploads/transcode.ts";
import { completeTusUpload, runTusSweepJob, TUS_PART_BYTES } from "../src/modules/uploads/tus.ts";
import { ANONYMOUS, uploadsRepo, withData } from "../src/data/index.ts";
import { HANDLERS } from "../src/modules/notifications/jobs.ts";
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
 * OUR OWN TUS ENDPOINT — OSO-1450 stage 2.
 *
 * The two clients are replayed request for request, with exactly the headers
 * their code sends and nothing else (no `X-Theta-Client`, no cookie, no
 * bearer): `mobile/src/dm/video.ts` (POST, then ONE PATCH of the whole file
 * from offset 0; after a drop HEAD, then the rest), and
 * `next-app/lib/api/videoUpload.ts`'s tus-js-client 4 (POST; PATCH per chunk,
 * reading the offset from each answer; HEAD then PATCH on a retry, and a
 * fresh POST when that HEAD is not 2xx; DELETE on `abort(true)`). Installed
 * store builds (1.0.7) never come here: under `VIDEO_HOST=local` they read
 * `videoHost` and send multipart. If either sequence stops working here, that
 * client stops sending video the day `VIDEO_HOST=local` is flipped.
 *
 * The local driver is a real directory; the S3 driver runs against an
 * in-process S3-shaped server (as `uploads-store.test.ts` does), so what it
 * proves is the requests, not that RGW accepts them.
 */

const CLIENT = { "x-theta-client": "theta-test/1.0" };

let app: FastifyInstance;
let port: number;
let root: string;
let owner: SeededUser;
let outsider: SeededUser;
let group: SeededGroup;
const cookies: Record<string, string> = {};
const queue = new RecordingQueue();

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "theta-tus-"));
  process.env.UPLOADS_DRIVER = "local";
  process.env.UPLOADS_LOCAL_ROOT = root;
  resetConfig();
  resetUploadStore();
  setJobQueue(queue);
  app = await buildServer();
  await app.listen({ port: 0, host: "127.0.0.1" });
  port = (app.server.address() as AddressInfo).port;
  owner = await createUser({ name: "Tegnsprogsbruger" });
  outsider = await createUser({ name: "Udenfor" });
  group = await createGroup({ privacyLevel: "private_group", slug: uniq("tegn") });
  await createMembership(owner.id, group.id);
  cookies[owner.id] = await signIn(owner.id);
  cookies[outsider.id] = await signIn(outsider.id);
});

beforeEach(() => queue.clear());

afterAll(async () => {
  await app.close();
  await closeFactories();
  await rm(root, { recursive: true, force: true });
  delete process.env.UPLOADS_LOCAL_ROOT;
  resetConfig();
  resetUploadStore();
});

/* helpers */

type Ticket = {
  upload: { id: number; status: string };
  tus: { endpoint: string; expires: number; headers: Record<string, string> };
};

async function mintTicket(
  filesize: number,
  opts: { user?: SeededUser; key?: string; filename?: string; sha1?: string } = {},
) {
  return app.inject({
    method: "POST",
    url: "/api/v1/uploads/video",
    headers: {
      ...CLIENT,
      cookie: cookies[(opts.user ?? owner).id]!,
      "idempotency-key": opts.key ?? uniq("key"),
    },
    payload: {
      filename: opts.filename ?? "besked.mov",
      sha1: opts.sha1 ?? "a".repeat(40),
      filesize,
      scope: { type: "group", id: group.id },
    },
  });
}

async function ticket(filesize: number): Promise<Ticket> {
  const res = await mintTicket(filesize);
  expect(res.statusCode).toBe(201);
  return res.json().data as Ticket;
}

const path = (url: string) => new URL(url).pathname;

async function row(id: number) {
  const rows = await admin<
    { status: string; host: string; external_id: string | null; url: string; sha1: string }[]
  >`SELECT status, host, external_id, url, sha1 FROM uploads WHERE id = ${id}`;
  return rows[0]!;
}

async function stagedBytes(id: number): Promise<Buffer | null> {
  const key = keyForUrl((await row(id)).url)!;
  const object = await uploadStore().get(key);
  if (!object) return null;
  const chunks: Buffer[] = [];
  for await (const c of object.body) chunks.push(c as Buffer);
  return Buffer.concat(chunks);
}

/** A byte compare that reports a length, not a 16 MB diff that runs vitest out of heap. */
function same(actual: Buffer | null | undefined, expected: Buffer): boolean | string {
  if (!actual) return "missing";
  return actual.equals(expected) || `got ${actual.byteLength} bytes, expected ${expected.byteLength}`;
}

/** The local driver's half-written file for a row, named by the handle its create opened. */
async function partialOf(id: number): Promise<string> {
  const r = await row(id);
  return join(root, `${keyForUrl(r.url)!}.${r.external_id!.slice("tus:".length)}.tus`);
}

const b64 = (s: string) => Buffer.from(s).toString("base64");

/** `mobile/src/dm/video.ts#tusUpload`'s create, header for header. */
function nativeCreate(t: Ticket, size: number) {
  return app.inject({
    method: "POST",
    url: path(t.tus.endpoint),
    headers: {
      ...t.tus.headers,
      "Tus-Resumable": "1.0.0",
      "Upload-Length": String(size),
      "Upload-Metadata": `filetype ${b64("video/quicktime")},title ${b64("besked.mov")}`,
    },
  });
}

/** Its PATCH, as expo-file-system's UploadTask sends it. */
function nativePatch(t: Ticket, url: string, body: Buffer, offset = 0) {
  return app.inject({
    method: "PATCH",
    url: path(url),
    headers: {
      ...t.tus.headers,
      "Tus-Resumable": "1.0.0",
      "Upload-Offset": String(offset),
      "Content-Type": "application/offset+octet-stream",
    },
    payload: body,
  });
}

/** tus-js-client's requests: `Tus-Resumable` plus the ticket's headers on every one. */
function webRequest(
  t: Ticket,
  method: "POST" | "HEAD" | "PATCH" | "DELETE",
  url: string,
  extra: Record<string, string> = {},
  body?: Buffer,
) {
  return app.inject({
    method,
    url: path(url),
    headers: { "Tus-Resumable": "1.0.0", ...t.tus.headers, ...extra },
    ...(body ? { payload: body } : {}),
  });
}

/** Send part of a PATCH over a real socket, wait until `landed` says it arrived, then drop. */
async function interruptedPatch(
  t: Ticket,
  url: string,
  offset: number,
  bytes: Buffer,
  landed: () => Promise<boolean>,
): Promise<void> {
  const req = httpRequest({
    host: "127.0.0.1",
    port,
    method: "PATCH",
    path: path(url),
    headers: {
      ...t.tus.headers,
      "Tus-Resumable": "1.0.0",
      "Upload-Offset": String(offset),
      "Content-Type": "application/offset+octet-stream",
      "Content-Length": String(bytes.byteLength + 1_000_000),
    },
  });
  req.on("error", () => {});
  req.write(bytes);
  const deadline = Date.now() + 10_000;
  while (!(await landed())) {
    if (Date.now() > deadline) throw new Error("the bytes never landed");
    await new Promise((r) => setTimeout(r, 20));
  }
  req.destroy();
  // Let the server see the reset before the next request.
  await new Promise((r) => setTimeout(r, 100));
}

function transcodeJobs(): number[] {
  return queue.for("theta.transcode").map((d) => Number(d.uploadId));
}

/* the ticket */

describe("POST /uploads/video with VIDEO_HOST=local", () => {
  it("answers a processing local row and a ticket for our own endpoint", async () => {
    const res = await mintTicket(1234, { sha1: "b".repeat(40) });
    expect(res.statusCode).toBe(201);
    const { upload, tus } = res.json().data as Ticket;
    expect(upload.status).toBe("processing");
    expect(res.headers.location).toBe(`/api/v1/uploads/${upload.id}`);
    expect(tus.endpoint).toBe("https://app.theta.dk/api/v1/uploads/tus");
    expect(Object.keys(tus.headers)).toEqual(["X-Theta-Upload-Token"]);
    expect(tus.expires).toBeGreaterThan(Date.now() / 1000 + 5 * 3600);

    const r = await row(upload.id);
    expect(r.host).toBe("local");
    expect(r.external_id).toBe("tus:");
    // The staging key, under a random name, never the client's declared hash.
    expect(r.url).toMatch(/^\/uploads\/default\/staging\/1X\/[0-9a-f]{40}\.mov$/);
    expect(r.sha1).not.toBe("b".repeat(40));
    expect(r.url).toContain(r.sha1);
    // Nothing is queued until the bytes are in.
    expect(transcodeJobs()).toEqual([]);
  });

  it("replays the same ticket under one Idempotency-Key", async () => {
    const key = uniq("key");
    const first = await mintTicket(10, { key });
    const again = await mintTicket(10, { key });
    expect(again.statusCode).toBe(201);
    expect(again.json().data).toEqual(first.json().data);
    expect(again.json().meta.idempotentReplay).toBe(true);
  });

  it("keeps the scope, type and size checks", async () => {
    expect((await mintTicket(10, { user: outsider })).statusCode).toBe(403);
    expect((await mintTicket(10, { filename: "noter.pdf" })).statusCode).toBe(415);
    expect((await mintTicket(4 * 1024 * 1024 * 1024 * 1024)).statusCode).toBe(413);
  });

  it("is off, with multipart in its place, when VIDEO_LOCAL_TUS is off", async () => {
    expect(platformMeta().uploads).toMatchObject({ videoHost: "local", videoTus: true });
    process.env.VIDEO_LOCAL_TUS = "0";
    resetConfig();
    const off = await buildServer();
    try {
      expect(platformMeta().uploads.videoTus).toBe(false);
      const res = await off.inject({
        method: "POST",
        url: "/api/v1/uploads/video",
        headers: { ...CLIENT, cookie: cookies[owner.id]!, "idempotency-key": uniq("key") },
        payload: { filename: "a.mov", sha1: "a".repeat(40), filesize: 1, scope: { type: "group", id: group.id } },
      });
      expect(res.statusCode).toBe(404);
    } finally {
      await off.close();
      delete process.env.VIDEO_LOCAL_TUS;
      resetConfig();
    }
  });
});

/* the clients, replayed */

describe("the native client (mobile/src/dm/video.ts)", () => {
  it("creates, sends the file in one PATCH, and the transcode job is queued", async () => {
    const file = randomBytes(300_000);
    const t = await ticket(file.byteLength);

    const created = await nativeCreate(t, file.byteLength);
    expect(created.statusCode).toBe(201);
    const url = new URL(created.headers.location as string, t.tus.endpoint).toString();
    expect(path(url)).toBe(`/api/v1/uploads/tus/${t.upload.id}`);

    const patched = await nativePatch(t, url, file);
    expect(patched.statusCode).toBe(204);
    expect(patched.headers["upload-offset"]).toBe(String(file.byteLength));
    expect(patched.headers["tus-resumable"]).toBe("1.0.0");

    expect(transcodeJobs()).toEqual([t.upload.id]);
    expect(queue.jobs.find((j) => j.queue === "theta.transcode")?.options).toEqual({ retryLimit: 2, expireInSeconds: 3600 });
    const r = await row(t.upload.id);
    expect(r.external_id).toBeNull();
    expect(r.status).toBe("processing");
    expect(same(await stagedBytes(t.upload.id), file)).toBe(true);
  });

  it("resumes from the server's offset after a drop", async () => {
    const file = randomBytes(200_000);
    const t = await ticket(file.byteLength);
    const url = new URL(
      (await nativeCreate(t, file.byteLength)).headers.location as string,
      t.tus.endpoint,
    ).toString();
    const partial = await partialOf(t.upload.id);
    await interruptedPatch(t, url, 0, file.subarray(0, 80_000), async () =>
      (await stat(partial).catch(() => null))?.size === 80_000,
    );

    const head = await webRequest(t, "HEAD", url);
    expect(head.statusCode).toBe(200);
    expect(head.headers["upload-offset"]).toBe("80000");
    expect(head.headers["upload-length"]).toBe(String(file.byteLength));

    const rest = await nativePatch(t, url, file.subarray(80_000), 80_000);
    expect(rest.statusCode).toBe(204);
    expect(same(await stagedBytes(t.upload.id), file)).toBe(true);
  });
});

describe("the web client (tus-js-client 4, next-app/lib/api/videoUpload.ts)", () => {
  it("creates, sends chunks, resumes with HEAD, and finishes", async () => {
    const file = randomBytes(90_000);
    const t = await ticket(file.byteLength);
    const created = await webRequest(t, "POST", t.tus.endpoint, { "Upload-Length": String(file.byteLength) });
    expect(created.statusCode).toBe(201);
    const url = new URL(created.headers.location as string, t.tus.endpoint).toString();

    const patch = (from: number, to: number) =>
      webRequest(
        t,
        "PATCH",
        url,
        { "Upload-Offset": String(from), "Content-Type": "application/offset+octet-stream" },
        file.subarray(from, to),
      );
    const first = await patch(0, 30_000);
    expect(first.statusCode).toBe(204);
    expect(first.headers["upload-offset"]).toBe("30000");

    // A retry after an error: HEAD on the upload's URL → PATCH from there.
    const head = await webRequest(t, "HEAD", url);
    expect(head.headers["upload-offset"]).toBe("30000");
    expect((await patch(30_000, 60_000)).headers["upload-offset"]).toBe("60000");
    const last = await patch(60_000, 90_000);
    expect(last.statusCode).toBe(204);
    expect(last.headers["upload-offset"]).toBe("90000");
    expect(transcodeJobs()).toEqual([t.upload.id]);

    // A HEAD after the end says so (tus-js-client then reports success).
    const done = await webRequest(t, "HEAD", url);
    expect(done.headers["upload-offset"]).toBe("90000");
    expect(done.headers["upload-length"]).toBe("90000");
  });

  it("terminates on abort(true): the bytes go and the row fails", async () => {
    const t = await ticket(1000);
    const url = new URL(
      (await webRequest(t, "POST", t.tus.endpoint, { "Upload-Length": "1000" })).headers.location as string,
      t.tus.endpoint,
    ).toString();
    await webRequest(t, "PATCH", url, { "Upload-Offset": "0", "Content-Type": "application/offset+octet-stream" }, randomBytes(400));
    const partial = await partialOf(t.upload.id);
    expect((await stat(partial)).size).toBe(400);

    const deleted = await webRequest(t, "DELETE", url);
    expect(deleted.statusCode).toBe(204);
    expect((await row(t.upload.id)).status).toBe("failed");
    expect(await stat(partial).catch(() => null)).toBeNull();
    // A resume after that is told the upload is gone, not invited to continue.
    expect((await webRequest(t, "HEAD", url)).statusCode).toBe(410);
  });
});

describe("a create on an upload under way (tus-js-client after a HEAD 5xx)", () => {
  it("leaves the bytes alone: the PATCH from 0 gets a 409, HEAD, and it resumes", async () => {
    const file = randomBytes(200_000);
    const t = await ticket(file.byteLength);
    const create = () => webRequest(t, "POST", t.tus.endpoint, { "Upload-Length": String(file.byteLength) });
    const url = new URL((await create()).headers.location as string, t.tus.endpoint).toString();
    const partial = await partialOf(t.upload.id);
    await interruptedPatch(t, url, 0, file.subarray(0, 60_000), async () =>
      (await stat(partial).catch(() => null))?.size === 60_000,
    );

    // The retry's HEAD hit a 5xx, so tus-js-client forgets the URL and creates.
    const again = await create();
    expect(again.statusCode).toBe(201);
    expect(path(new URL(again.headers.location as string, t.tus.endpoint).toString())).toBe(path(url));
    const octets = { "Content-Type": "application/offset+octet-stream" };
    const fromZero = await webRequest(t, "PATCH", url, { ...octets, "Upload-Offset": "0" }, file);
    expect(fromZero.statusCode).toBe(409);
    const head = await webRequest(t, "HEAD", url);
    expect(head.headers["upload-offset"]).toBe("60000");
    const rest = await webRequest(t, "PATCH", url, { ...octets, "Upload-Offset": "60000" }, file.subarray(60_000));
    expect(rest.statusCode).toBe(204);
    expect(same(await stagedBytes(t.upload.id), file)).toBe(true);
    expect(transcodeJobs()).toEqual([t.upload.id]);
  });
});

describe("two first creates at once (local driver)", () => {
  it("leaves the winner's partial file alone: HEAD answers and the upload completes", async () => {
    const file = randomBytes(5000);
    // A few tickets, since the race need not be lost every time.
    for (let i = 0; i < 4; i++) {
      const other = await ticket(file.byteLength);
      const create = () => webRequest(other, "POST", other.tus.endpoint, { "Upload-Length": String(file.byteLength) });
      expect((await Promise.all([create(), create()])).map((r) => r.statusCode)).toEqual([201, 201]);
      const head = await webRequest(other, "HEAD", `${other.tus.endpoint}/${other.upload.id}`);
      expect(head.statusCode).toBe(200);
    }
    const t = await ticket(file.byteLength);
    const create = () => webRequest(t, "POST", t.tus.endpoint, { "Upload-Length": String(file.byteLength) });
    const both = await Promise.all([create(), create()]);
    expect(both.map((r) => r.statusCode)).toEqual([201, 201]);
    const url = new URL(both[0]!.headers.location as string, t.tus.endpoint).toString();
    const head = await webRequest(t, "HEAD", url);
    expect(head.statusCode).toBe(200);
    expect(head.headers["upload-offset"]).toBe("0");
    const patched = await webRequest(t, "PATCH", url, { "Content-Type": "application/offset+octet-stream", "Upload-Offset": "0" }, file);
    expect(patched.statusCode).toBe(204);
    expect(same(await stagedBytes(t.upload.id), file)).toBe(true);
    expect(transcodeJobs()).toEqual([t.upload.id]);
  });
});

describe("completion", () => {
  const octets = { "Content-Type": "application/offset+octet-stream" };
  async function started(size: number) {
    const t = await ticket(size);
    const res = await webRequest(t, "POST", t.tus.endpoint, { "Upload-Length": String(size) });
    return { t, url: new URL(res.headers.location as string, t.tus.endpoint).toString() };
  }

  it("is finished by HEAD when every byte is stored but nobody completed it", async () => {
    const { t, url } = await started(500);
    // The bytes landed; the request that would have completed died.
    await writeFile(await partialOf(t.upload.id), randomBytes(500));
    const head = await webRequest(t, "HEAD", url);
    expect(head.statusCode).toBe(200);
    expect(head.headers["upload-offset"]).toBe("500");
    expect(transcodeJobs()).toEqual([t.upload.id]);
    expect((await row(t.upload.id)).external_id).toBeNull();
    // And it stays done: another HEAD enqueues nothing more.
    await webRequest(t, "HEAD", url);
    expect(transcodeJobs()).toEqual([t.upload.id]);
  });

  it("queues one job when two requests complete it at once, and the loser is no 500", async () => {
    const file = randomBytes(1000);
    const { t, url } = await started(file.byteLength);
    await writeFile(await partialOf(t.upload.id), file);
    // Two completions of the same stored bytes; one rename wins, the other
    // finds the object already in place.
    const r = (await withData(ANONYMOUS, (ctx) => uploadsRepo.findById(ctx, t.upload.id)))!;
    const handle = r.externalId!.slice("tus:".length);
    await Promise.all([completeTusUpload(r, handle), completeTusUpload(r, handle)]);
    expect(transcodeJobs()).toEqual([t.upload.id]);
    const head = await webRequest(t, "HEAD", url);
    expect(head.statusCode).toBe(200);
    expect(head.headers["upload-offset"]).toBe("1000");
    expect(same(await stagedBytes(t.upload.id), file)).toBe(true);

    // The same for final PATCHes racing.
    queue.clear();
    const other = await started(file.byteLength);
    const patch = () => webRequest(other.t, "PATCH", other.url, { ...octets, "Upload-Offset": "0" }, file);
    const patched = await Promise.all([patch(), patch(), patch()]);
    for (const a of patched) expect([204, 409]).toContain(a.statusCode);
    expect(transcodeJobs()).toEqual([other.t.upload.id]);
  });

  it("recovers a completion whose marker was never cleared (object in place, partial gone)", async () => {
    const file = randomBytes(300);
    const { t, url } = await started(file.byteLength);
    const key = keyForUrl((await row(t.upload.id)).url)!;
    // What a completed rename leaves when the database write after it failed.
    const partial = await partialOf(t.upload.id);
    await writeFile(partial, file);
    await rename(partial, join(root, key));
    expect((await row(t.upload.id)).external_id).toMatch(/^tus:[0-9a-f]{16}$/);

    const res = await webRequest(t, "PATCH", url, { ...octets, "Upload-Offset": "300" }, Buffer.alloc(0));
    expect(res.statusCode).toBe(204);
    expect(res.headers["upload-offset"]).toBe("300");
    expect(transcodeJobs()).toEqual([t.upload.id]);
    expect((await row(t.upload.id)).external_id).toBeNull();
  });
});

/* refusals */

describe("the protocol's refusals", () => {
  async function started(size: number) {
    const t = await ticket(size);
    const res = await webRequest(t, "POST", t.tus.endpoint, { "Upload-Length": String(size) });
    return { t, url: new URL(res.headers.location as string, t.tus.endpoint).toString() };
  }
  const octets = { "Content-Type": "application/offset+octet-stream" };

  it("refuses a missing, forged or other upload's token with 403", async () => {
    const { t, url } = await started(100);
    const other = await ticket(100);
    const bare = await app.inject({ method: "HEAD", url: path(url), headers: { "Tus-Resumable": "1.0.0" } });
    expect(bare.statusCode).toBe(403);
    const forged = t.tus.headers["X-Theta-Upload-Token"]!.replace(/.$/, (c) => (c === "A" ? "B" : "A"));
    expect(
      (await app.inject({ method: "HEAD", url: path(url), headers: { "Tus-Resumable": "1.0.0", "X-Theta-Upload-Token": forged } })).statusCode,
    ).toBe(403);
    expect((await webRequest(other, "HEAD", url)).statusCode).toBe(403);
    // The session does not stand in for the token.
    const cookie = await app.inject({ method: "HEAD", url: path(url), headers: { "Tus-Resumable": "1.0.0", cookie: cookies[owner.id]! } });
    expect(cookie.statusCode).toBe(403);
  });

  it("refuses a create whose Upload-Length is not the ticket's size", async () => {
    const t = await ticket(100);
    expect((await webRequest(t, "POST", t.tus.endpoint, { "Upload-Length": "101" })).statusCode).toBe(400);
    expect((await webRequest(t, "POST", t.tus.endpoint, { "Upload-Defer-Length": "1" })).statusCode).toBe(400);
  });

  it("answers 409 for a PATCH at the wrong offset", async () => {
    const { t, url } = await started(100);
    const res = await webRequest(t, "PATCH", url, { ...octets, "Upload-Offset": "10" }, randomBytes(10));
    expect(res.statusCode).toBe(409);
  });

  it("refuses more bytes than declared with 413", async () => {
    const { t, url } = await started(100);
    const res = await webRequest(t, "PATCH", url, { ...octets, "Upload-Offset": "0" }, randomBytes(101));
    expect(res.statusCode).toBe(413);
    expect(transcodeJobs()).toEqual([]);
  });

  it("refuses another protocol version with 412 and another body type with 415", async () => {
    const { t, url } = await started(100);
    const old = await app.inject({ method: "HEAD", url: path(url), headers: { ...t.tus.headers, "Tus-Resumable": "0.2.2" } });
    expect(old.statusCode).toBe(412);
    const json = await webRequest(t, "PATCH", url, { "Upload-Offset": "0", "Content-Type": "application/json" }, Buffer.from("{}"));
    expect(json.statusCode).toBe(415);
  });
});

/* the sweeps */

describe("the sweeps", () => {
  it("leaves a TUS upload still receiving bytes out of the thirty-minute stuck sweep", async () => {
    const t = await ticket(100);
    await admin`UPDATE uploads SET created_at = now() - interval '2 hours' WHERE id = ${t.upload.id}`;
    await runReapStuckUploadsJob();
    expect((await row(t.upload.id)).status).toBe("processing");
  });

  it("restarts the row's clock when the last byte lands", async () => {
    const t = await ticket(10);
    const url = new URL(
      (await nativeCreate(t, 10)).headers.location as string,
      t.tus.endpoint,
    ).toString();
    await admin`UPDATE uploads SET created_at = now() - interval '2 hours' WHERE id = ${t.upload.id}`;
    expect((await nativePatch(t, url, randomBytes(10))).statusCode).toBe(204);
    await runReapStuckUploadsJob();
    expect((await row(t.upload.id)).status).toBe("processing");
  });

  it("fails an upload nobody can finish any more and deletes its partial bytes", async () => {
    const t = await ticket(100);
    const url = new URL(
      (await nativeCreate(t, 100)).headers.location as string,
      t.tus.endpoint,
    ).toString();
    // This one completes, so it is not abandoned however old it is.
    expect((await nativePatch(t, url, randomBytes(100))).statusCode).toBe(204);
    const stale = await ticket(100);
    await nativeCreate(stale, 100);
    const partial = await partialOf(stale.upload.id);
    await admin`UPDATE uploads SET created_at = now() - interval '7 hours' WHERE id IN (${t.upload.id}, ${stale.upload.id})`;

    const swept = await runTusSweepJob();
    expect(swept.abandoned).toBe(1);
    expect((await row(stale.upload.id)).status).toBe("failed");
    expect(await stat(partial).catch(() => null)).toBeNull();
    expect((await row(t.upload.id)).status).toBe("processing");
  });
});

/* the S3 driver */

/**
 * An S3-shaped server with just the multipart calls the TUS sink makes:
 * create, upload part, list parts, complete, abort, and list uploads.
 */
const objects = new Map<string, Buffer>();
const multiparts = new Map<string, { key: string; parts: Map<number, Buffer>; initiated: Date }>();
let s3: Server;
const listings: string[] = [];
let denyListing = false;

function xml(res: import("node:http").ServerResponse, status: number, body: string) {
  res.writeHead(status, { "content-type": "application/xml" }).end(body);
}

function startFakeS3(): Promise<string> {
  s3 = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const [rawPath, rawQuery] = (req.url ?? "").split("?");
      const q = new URLSearchParams(rawQuery ?? "");
      const [, bucket, ...rest] = decodeURIComponent(rawPath!).split("/");
      const key = rest.join("/");
      const body = Buffer.concat(chunks);
      const upload = q.get("uploadId") ? multiparts.get(q.get("uploadId")!) : undefined;
      if (req.method === "POST" && q.has("uploads")) {
        const id = randomUUID();
        multiparts.set(id, { key, parts: new Map(), initiated: new Date() });
        return xml(res, 200, `<InitiateMultipartUploadResult><Bucket>${bucket}</Bucket><Key>${key}</Key><UploadId>${id}</UploadId></InitiateMultipartUploadResult>`);
      }
      if (req.method === "GET" && q.has("uploads")) {
        listings.push(q.get("prefix") ?? "");
        if (denyListing) return xml(res, 403, "<Error><Code>AccessDenied</Code><Message>no</Message></Error>");
        const list = [...multiparts.entries()]
          .map(([id, u]) => `<Upload><Key>${u.key}</Key><UploadId>${id}</UploadId><Initiated>${u.initiated.toISOString()}</Initiated></Upload>`)
          .join("");
        return xml(res, 200, `<ListMultipartUploadsResult><Bucket>${bucket}</Bucket><IsTruncated>false</IsTruncated>${list}</ListMultipartUploadsResult>`);
      }
      // Object listing, for stage 1's quarantine sweep on the same reap tick.
      if (req.method === "GET" && q.get("list-type") === "2") {
        const prefix = q.get("prefix") ?? "";
        const list = [...objects.entries()]
          .filter(([k]) => k.startsWith(prefix))
          .map(([k, b]) => `<Contents><Key>${k}</Key><LastModified>${new Date().toISOString()}</LastModified><Size>${b.byteLength}</Size></Contents>`)
          .join("");
        return xml(res, 200, `<ListBucketResult><Name>${bucket}</Name><Prefix>${prefix}</Prefix><IsTruncated>false</IsTruncated>${list}</ListBucketResult>`);
      }
      if (q.has("uploadId") && !upload) return xml(res, 404, "<Error><Code>NoSuchUpload</Code></Error>");
      if (upload && req.method === "PUT") {
        upload.parts.set(Number(q.get("partNumber")), body);
        res.writeHead(200, { ETag: `"p${q.get("partNumber")}"` }).end();
        return;
      }
      if (upload && req.method === "GET") {
        const parts = [...upload.parts.entries()]
          .sort(([a], [b]) => a - b)
          .map(([n, b]) => `<Part><PartNumber>${n}</PartNumber><ETag>"p${n}"</ETag><Size>${b.byteLength}</Size></Part>`)
          .join("");
        return xml(res, 200, `<ListPartsResult><Bucket>${bucket}</Bucket><Key>${key}</Key><UploadId>${q.get("uploadId")}</UploadId><IsTruncated>false</IsTruncated>${parts}</ListPartsResult>`);
      }
      if (upload && req.method === "POST") {
        const named = [...body.toString().matchAll(/<PartNumber>(\d+)<\/PartNumber>/g)].map((m) => Number(m[1]));
        objects.set(key, Buffer.concat(named.map((n) => upload.parts.get(n)!)));
        multiparts.delete(q.get("uploadId")!);
        return xml(res, 200, `<CompleteMultipartUploadResult><Key>${key}</Key><ETag>"whole"</ETag></CompleteMultipartUploadResult>`);
      }
      if (upload && req.method === "DELETE") {
        multiparts.delete(q.get("uploadId")!);
        res.writeHead(204).end();
        return;
      }
      const found = objects.get(key);
      if (!found) return xml(res, 404, "<Error><Code>NoSuchKey</Code></Error>");
      res.writeHead(200, { "content-length": String(found.byteLength) }).end(found);
    });
  });
  return new Promise((resolve) =>
    s3.listen(0, "127.0.0.1", () => resolve(`http://127.0.0.1:${(s3.address() as AddressInfo).port}`)),
  );
}

describe("on the S3 driver", () => {
  const S3_ENV = ["UPLOADS_S3_BUCKET", "UPLOADS_S3_ENDPOINT", "UPLOADS_S3_ACCESS_KEY_ID", "UPLOADS_S3_SECRET_ACCESS_KEY"];

  beforeAll(async () => {
    const endpoint = await startFakeS3();
    process.env.UPLOADS_DRIVER = "s3";
    process.env.UPLOADS_S3_BUCKET = "theta-uploads";
    process.env.UPLOADS_S3_ENDPOINT = endpoint;
    process.env.UPLOADS_S3_ACCESS_KEY_ID = "theta";
    process.env.UPLOADS_S3_SECRET_ACCESS_KEY = "theta-secret";
    resetConfig();
    resetUploadStore();
  });

  afterAll(async () => {
    for (const name of S3_ENV) delete process.env[name];
    process.env.UPLOADS_DRIVER = "local";
    resetConfig();
    resetUploadStore();
    await new Promise<void>((r) => s3.close(() => r()));
  });

  const size = TUS_PART_BYTES * 2 + 12_345;

  it("takes the native client's one big PATCH as whole parts plus a short last one", async () => {
    const file = randomBytes(size);
    const t = await ticket(size);
    const url = new URL((await nativeCreate(t, size)).headers.location as string, t.tus.endpoint).toString();
    const res = await nativePatch(t, url, file);
    expect(res.statusCode).toBe(204);
    expect(res.headers["upload-offset"]).toBe(String(size));
    expect(same(objects.get(keyForUrl((await row(t.upload.id)).url)!), file)).toBe(true);
    expect(transcodeJobs()).toEqual([t.upload.id]);
  });

  it("keeps the whole parts of a dropped PATCH and resumes from the last one", async () => {
    const file = randomBytes(size);
    const t = await ticket(size);
    const url = new URL((await nativeCreate(t, size)).headers.location as string, t.tus.endpoint).toString();
    const handle = (await row(t.upload.id)).external_id!.slice("tus:".length);
    // A part and a half arrive, then the line drops.
    await interruptedPatch(t, url, 0, file.subarray(0, TUS_PART_BYTES + 1000), async () =>
      (multiparts.get(handle)?.parts.size ?? 0) === 1,
    );

    // The half part is gone; HEAD says to continue from the part boundary.
    const head = await webRequest(t, "HEAD", url);
    expect(head.headers["upload-offset"]).toBe(String(TUS_PART_BYTES));

    // tus-js-client's chunks (a multiple of the part size) from there.
    const octets = { "Content-Type": "application/offset+octet-stream" };
    const next = await webRequest(t, "PATCH", url, { ...octets, "Upload-Offset": String(TUS_PART_BYTES) }, file.subarray(TUS_PART_BYTES, 2 * TUS_PART_BYTES));
    expect(next.headers["upload-offset"]).toBe(String(2 * TUS_PART_BYTES));
    const last = await webRequest(t, "PATCH", url, { ...octets, "Upload-Offset": String(2 * TUS_PART_BYTES) }, file.subarray(2 * TUS_PART_BYTES));
    expect(last.statusCode).toBe(204);
    expect(same(objects.get(keyForUrl((await row(t.upload.id)).url)!), file)).toBe(true);
  });

  it("keeps the multipart upload on a second create, and aborts stale ones in the sweep", async () => {
    const t = await ticket(100);
    await nativeCreate(t, 100);
    const first = (await row(t.upload.id)).external_id!.slice("tus:".length);
    await nativeCreate(t, 100);
    const second = (await row(t.upload.id)).external_id!.slice("tus:".length);
    expect(second).toBe(first);
    expect(multiparts.has(first)).toBe(true);

    // Somebody else's, a day old: the sweep aborts it; today's stays.
    multiparts.set("orphan", { key: "default/staging/1X/x.mov", parts: new Map(), initiated: new Date(Date.now() - 25 * 3600_000) });
    const swept = await runTusSweepJob();
    expect(swept.aborted).toBeGreaterThanOrEqual(1);
    expect(multiparts.has("orphan")).toBe(false);
    expect(multiparts.has(second)).toBe(true);
    expect(listings.at(-1)).toBe("default/");
  });

  it("never lets an RGW that refuses the listing stop the rest of the sweep", async () => {
    denyListing = true;
    try {
      listings.length = 0;
      const out = (await HANDLERS["theta.reap-stuck-uploads"]({})) as { tus: { aborted: number }; repaired: number };
      expect(listings.length).toBeGreaterThan(0);
      expect(out.tus.aborted).toBe(0);
      // The repair arm, which runs after this one, still ran.
      expect(typeof out.repaired).toBe("number");
    } finally {
      denyListing = false;
    }
  });

  it("leaves the bucket alone while VIDEO_HOST=bunny", async () => {
    const bunny = {
      VIDEO_HOST: "bunny",
      BUNNY_LIBRARY_ID: "1",
      BUNNY_STREAM_API_KEY: "k",
      BUNNY_READONLY_API_KEY: "r",
      BUNNY_CDN_HOST: "vz-test.b-cdn.net",
      BUNNY_TOKEN_KEY: "t",
    };
    Object.assign(process.env, bunny);
    resetConfig();
    try {
      listings.length = 0;
      await runTusSweepJob();
      expect(listings).toEqual([]);
    } finally {
      for (const name of Object.keys(bunny)) delete process.env[name];
      resetConfig();
    }
  });

  it("finishes an upload whose multipart was completed but whose marker was not cleared", async () => {
    const file = randomBytes(1000);
    const t = await ticket(file.byteLength);
    const url = new URL((await nativeCreate(t, file.byteLength)).headers.location as string, t.tus.endpoint).toString();
    const handle = (await row(t.upload.id)).external_id!.slice("tus:".length);
    // CompleteMultipartUpload went through, then the database write did not.
    objects.set(keyForUrl((await row(t.upload.id)).url)!, file);
    multiparts.delete(handle);

    const head = await webRequest(t, "HEAD", url);
    expect(head.statusCode).toBe(200);
    expect(head.headers["upload-offset"]).toBe(String(file.byteLength));
    expect(transcodeJobs()).toEqual([t.upload.id]);
    expect((await row(t.upload.id)).external_id).toBeNull();
  });
});
