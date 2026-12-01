import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withData } from "../src/data/context.ts";
import { uploadsRepo } from "../src/data/index.ts";
import type { UploadStatus } from "../src/data/uploads.ts";
import { prepareUpload } from "../src/modules/uploads/hygiene.ts";
import { initialStatus, needsProcessing } from "../src/modules/uploads/processing.ts";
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
 * AN UPLOAD THAT IS NOT FINISHED YET — `uploads.status`, media pipeline §3.2
 *
 * `theta-internal/port/media-pipeline.md` slice 4 built the column, the transition and
 * the refusal; slice 6 opened the seam, so a `processing` row is now something
 * a member can actually reach by uploading a video. These tests are still
 * about the STATE MACHINE and drive the row directly — what the transcode job
 * does with it lives in `test/transcode.test.ts`.
 *
 * WHAT THESE TESTS PIN, in the order the states occur:
 *
 *  1. THE SEAM. `needsProcessing` answers true for a video and false for
 *     everything else, which is the one predicate that decides whether an
 *     upload is finished when the request returns.
 *  2. THE TRANSITION IS A DATABASE PREDICATE. `finishProcessing` is
 *     `WHERE status = 'processing'` and reports whether it won — which is what
 *     makes a retried, double-scheduled or already-reaped job harmless, the
 *     rule `modules/notifications/jobs.ts` imposes on every job in this
 *     service.
 *  3. THE STATE IS ON THE WIRE. `GET /uploads/{id}` is what the composer
 *     polls, so it has to report all three.
 *  4. WHICH STATES MAY BE ATTACHED. `processing` may (OSO-490 reversed D1 —
 *     the member posts and the row is held back by `published_at` instead),
 *     `failed` may not. See the block at the bottom of this file.
 */

let app: FastifyInstance;

let owner: SeededUser;
let group: SeededGroup;

const cookies: Record<string, string> = {};
const CLIENT = { "x-theta-client": "theta-test/1.0" };

/** An upload row owned by `owner`, in whatever state the test needs. */
async function seedUpload(status: UploadStatus, scopeId = group.id): Promise<number> {
  const name = `${uniq("klip")}.mp4`;
  const rows = await admin<{ id: number }[]>`
    INSERT INTO uploads (sha1, original_filename, url, extension, content_type,
                         filesize, user_id, scope_type, scope_id, status)
    VALUES (${uniq("sha")}, ${name}, ${`/uploads/${name}`}, 'mp4', 'video/mp4',
            4096, ${owner.id}, 'group', ${scopeId}, ${status})
    RETURNING id`;
  return Number(rows[0]!.id);
}

async function statusOf(id: number): Promise<string> {
  const rows = await admin<{ status: string }[]>`
    SELECT status FROM uploads WHERE id = ${id}`;
  return rows[0]!.status;
}

/** The transition, run the way the transcode job will run it. */
function finish(id: number, outcome: "ready" | "failed"): Promise<boolean> {
  return withData({ id: null, isStaff: false }, (ctx) =>
    uploadsRepo.finishProcessing(ctx, id, outcome),
  );
}

function readUpload(id: number) {
  return app.inject({
    method: "GET",
    url: `/api/v1/uploads/${id}`,
    headers: { ...CLIENT, cookie: cookies[owner.id]! },
  });
}

function createPost(uploadId: number) {
  return app.inject({
    method: "POST",
    url: `/api/v1/groups/${group.slug}/posts`,
    headers: {
      ...CLIENT,
      cookie: cookies[owner.id]!,
      "idempotency-key": `key-${Math.random().toString(36).slice(2)}-${Date.now()}`,
    },
    payload: {
      bodyMarkdown: "Se her",
      attachments: [{ uploadId, kind: "video" }],
    },
  });
}

beforeAll(async () => {
  app = await buildServer();
  await app.ready();

  owner = await createUser({ name: "Optager" });
  group = await createGroup({ privacyLevel: "public_group", slug: uniq("video") });
  await createMembership(owner.id, group.id);
  cookies[owner.id] = await signIn(owner.id);
});

afterAll(async () => {
  await app.close();
  await closeFactories();
});

describe("the seam: a video needs processing, and nothing else does", () => {
  it("answers true for a video — the ONE line slice 6 changed", async () => {
    const prepared = await prepareUpload({
      filename: "ferie.mp4",
      // Not a real MP4: `prepareUpload` only decodes rasters, so a video is
      // size-checked and passed through. The predicate reads the EXTENSION and
      // never the bytes (see the note there), which is what makes this
      // assertion about the seam and not about ffmpeg.
      bytes: Buffer.from("not really an mp4, and nothing here reads it"),
    });
    expect(prepared.extension).toBe("mp4");
    expect(needsProcessing(prepared)).toBe(true);
    expect(initialStatus(prepared)).toBe("processing");
  });

  it("answers false for everything else", async () => {
    const prepared = await prepareUpload({
      filename: "aftale.pdf",
      bytes: Buffer.from("%PDF-1.4\n%theta\n"),
    });
    expect(needsProcessing(prepared)).toBe(false);
    expect(initialStatus(prepared)).toBe("ready");
  });
});

describe("finishProcessing — one transition, guarded by the row's own state", () => {
  it("takes a processing row to ready and says it won", async () => {
    const id = await seedUpload("processing");
    expect(await finish(id, "ready")).toBe(true);
    expect(await statusOf(id)).toBe("ready");
  });

  it("takes a processing row to failed", async () => {
    const id = await seedUpload("processing");
    expect(await finish(id, "failed")).toBe(true);
    expect(await statusOf(id)).toBe("failed");
  });

  /**
   * THE IDEMPOTENCY. A job that runs twice — a pg-boss retry, a hand-requeued
   * id — must be harmless, and the second run has to be able to TELL that it
   * lost. `WHERE status = 'processing'` is what makes that one statement
   * instead of a read followed by a write.
   */
  it("loses the second time, and changes nothing", async () => {
    const id = await seedUpload("processing");
    expect(await finish(id, "ready")).toBe(true);
    expect(await finish(id, "failed")).toBe(false);
    expect(await statusOf(id)).toBe("ready");
  });

  it("cannot re-open a ready row", async () => {
    const id = await seedUpload("ready");
    expect(await finish(id, "failed")).toBe(false);
    expect(await statusOf(id)).toBe("ready");
  });

  it("cannot rescue a failed row", async () => {
    const id = await seedUpload("failed");
    expect(await finish(id, "ready")).toBe(false);
    expect(await statusOf(id)).toBe("failed");
  });

  /** The composer was abandoned and the reaper took the row while the job ran. */
  it("says it lost for a row that no longer exists", async () => {
    expect(await finish(987_654_321, "ready")).toBe(false);
  });

  /** The CHECK constraint from drizzle/0025, which closes the vocabulary. */
  it("refuses a state outside the vocabulary at the database", async () => {
    const id = await seedUpload("ready");
    await expect(
      admin`UPDATE uploads SET status = 'done' WHERE id = ${id}`,
    ).rejects.toThrow(/uploads_status_known/);
  });
});

describe("GET /api/v1/uploads/{id} — what the composer polls", () => {
  it("reports ready, which is every upload this service writes", async () => {
    const id = await seedUpload("ready");
    const res = await readUpload(id);
    expect(res.statusCode).toBe(200);
    expect(res.json().data.status).toBe("ready");
  });

  it("reports processing while the file is not the one we will serve", async () => {
    const id = await seedUpload("processing");
    expect((await readUpload(id)).json().data.status).toBe("processing");
  });

  it("reports failed, which is the composer's cue to refuse the file", async () => {
    const id = await seedUpload("failed");
    expect((await readUpload(id)).json().data.status).toBe("failed");
  });

  it("follows the row across the transition, which is what makes polling work", async () => {
    const id = await seedUpload("processing");
    expect((await readUpload(id)).json().data.status).toBe("processing");
    await finish(id, "ready");
    expect((await readUpload(id)).json().data.status).toBe("ready");
  });
});

/**
 * Which states may be attached — OSO-490 reversed half of this.
 *
 * This block used to assert that BOTH non-ready states were refused, because
 * D1 said the composer waits for the transcode. OSO-490 reverses D1: the
 * member presses Slå op as soon as the upload is accepted and the post is held
 * back by `published_at` instead. So `processing` is now attachable, and the
 * refusal that used to be here would refuse the whole feature.
 *
 * `failed` IS STILL REFUSED, and the asymmetry is the point: a `processing`
 * row is a file we have not finished with, while a `failed` row is one we
 * decided not to serve — attaching it would create a post nothing can ever
 * publish, because `settleReferrers` has nothing left to wait for.
 */
describe("what may be attached, and what happens to the post", () => {
  it("accepts a processing upload and holds the post back", async () => {
    const id = await seedUpload("processing");
    const res = await createPost(id);

    expect(res.statusCode).toBe(201);
    expect(res.json().data.attachments[0].uploadId).toBe(id);

    const rows = await admin<{ published_at: Date | null }[]>`
      SELECT published_at FROM posts WHERE id = ${res.json().data.id}`;
    // The row exists and the author has it back; nobody else can see it until
    // the worker finishes. That is the whole of the reversal.
    expect(rows[0]!.published_at).toBeNull();
  });

  /**
   * §3.5, and the decision the product owner made explicitly: a file we could
   * not process is REFUSED. It is never attached and its original bytes are
   * never served as a fallback — that fallback IS OSO-437's symptom.
   *
   * The refusal lives in `contentRepo.findUploads`, not in the composer, so it
   * does not depend on the client being ours, being current, or being a
   * browser at all.
   */
  it("refuses a failed upload, rather than attaching the original", async () => {
    const id = await seedUpload("failed");
    const res = await createPost(id);

    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe("attachmentNotOwned");
    expect(res.json().error.fields[0].path).toBe("attachments.0.uploadId");

    const rows = await admin<{ n: number }[]>`
      SELECT count(*)::int AS n FROM post_attachments WHERE upload_id = ${id}`;
    expect(rows[0]!.n).toBe(0);
  });

  it("publishes at once when the upload was already ready", async () => {
    const id = await seedUpload("processing");
    expect(await finish(id, "ready")).toBe(true);

    const res = await createPost(id);
    expect(res.statusCode).toBe(201);
    expect(res.json().data.attachments[0].uploadId).toBe(id);

    const rows = await admin<{ published_at: Date | null }[]>`
      SELECT published_at FROM posts WHERE id = ${res.json().data.id}`;
    // Nothing pending, so the route publishes inline — an ordinary post
    // behaves exactly as it always did.
    expect(rows[0]!.published_at).not.toBeNull();
  });
});
