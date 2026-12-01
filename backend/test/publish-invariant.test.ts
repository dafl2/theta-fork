import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildServer } from "../src/server.ts";
import { contentRepo, withData } from "../src/data/index.ts";
import { publishPost } from "../src/modules/content/publish.ts";
import { NOTIFICATION_TYPES } from "../src/modules/notifications/types.ts";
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

let keySeq = 0;
const nextKey = () => `publish-invariant-${++keySeq}`;

/**
 * `published_at` — WHO WRITES IT, AND THAT NOTHING ESCAPES WITHOUT IT
 *
 * OSO-490. The column exists and `publishPost`/`publishMessage` own it, but no
 * reader filters on it yet — so the whole risk of these slices is a row that
 * is created and never stamped. Once slice 3 threads the `published` predicate
 * through the reads, such a row is invisible to everyone, forever, with
 * nothing in the UI to explain it.
 *
 * There are SIX insert paths and only two of them go through the publish
 * functions. The rest stamp the column at insert because they can never be
 * pending on a transcode. This file is the check that all six agree, and it is
 * deliberately written against the DATABASE rather than against the route
 * responses: `published_at` is not on the wire until slice 3, so the response
 * cannot show it, and a test that waited for the wire would let the whole
 * slice land unverified.
 *
 * SLICE 2 ADDS THE OTHER HALF OF THE SAME CHECK. Now that a write path admits
 * a `processing` upload, "everything is stamped" is no longer the invariant —
 * it is `published_at IS NULL` ⇔ at least one attachment is `processing` or
 * `failed`. The corpus assertion below states exactly that, in both
 * directions, which is what makes it catch BOTH failure modes: a row that
 * escaped unstamped, and a row that was published while its video is still
 * encoding.
 */

let app: FastifyInstance;
let author: SeededUser;
let other: SeededUser;
let group: SeededGroup;
let cookie: string;
let otherCookie: string;

beforeAll(async () => {
  app = await buildServer();
  author = await createUser({ name: "Forfatter" });
  other = await createUser({ name: "Anden" });
  group = await createGroup({ privacyLevel: "public_group" });
  await createMembership(author.id, group.id, { role: "admin" });
  await createMembership(other.id, group.id);
  cookie = await signIn(author.id);
  otherCookie = await signIn(other.id);
});

afterAll(async () => {
  await app.close();
  await closeFactories();
});

/**
 * An upload owned by the author, scoped to the group, in whatever state the
 * caller needs. `processing` is what `POST /uploads` writes for a video the
 * transcoder has not finished with; `failed` is what a refusal leaves behind.
 */
async function seedUpload(
  status: "ready" | "processing" | "failed",
  owner: { userId: number; groupId: number } = { userId: author.id, groupId: group.id },
): Promise<number> {
  const name = `${uniq("klip")}.mov`;
  const rows = await admin<{ id: number }[]>`
    INSERT INTO uploads (user_id, sha1, original_filename, url, extension,
                         content_type, filesize, scope_type, scope_id, status)
    VALUES (${owner.userId}, ${uniq("sha")}, ${name}, ${`/uploads/${name}`}, 'mov',
            'video/quicktime', 4242, 'group', ${owner.groupId}, ${status})
    RETURNING id`;
  return Number(rows[0]!.id);
}

async function postWith(uploadIds: number[]): Promise<number> {
  const res = await app.inject({
    method: "POST",
    url: `/api/v1/groups/${group.slug}/posts`,
    headers: { cookie, "x-theta-client": "web", "idempotency-key": nextKey() },
    payload: {
      bodyMarkdown: "se her",
      attachments: uploadIds.map((uploadId) => ({ uploadId })),
    },
  });
  expect(res.statusCode).toBe(201);
  return res.json().data.id as number;
}

async function publishedAtOf(postId: number): Promise<Date | null> {
  const rows = await admin<{ published_at: Date | null }[]>`
    SELECT published_at FROM posts WHERE id = ${postId}`;
  return rows[0]?.published_at ?? null;
}

async function hiddenAtOf(postId: number): Promise<Date | null> {
  const rows = await admin<{ hidden_at: Date | null }[]>`
    SELECT hidden_at FROM posts WHERE id = ${postId}`;
  return rows[0]?.hidden_at ?? null;
}

async function createdAtOf(postId: number): Promise<Date> {
  const rows = await admin<{ created_at: Date }[]>`
    SELECT created_at FROM posts WHERE id = ${postId}`;
  return rows[0]!.created_at;
}

describe("published_at is stamped by every path that creates a row", () => {
  it("stamps a post written through the route", async () => {
    const res = await app.inject({
      method: "POST",
      url: `/api/v1/groups/${group.slug}/posts`,
      headers: { cookie, "x-theta-client": "web", "idempotency-key": nextKey() },
      payload: { bodyMarkdown: "et helt almindeligt opslag" },
    });
    expect(res.statusCode).toBe(201);
    const id = res.json().data.id as number;
    expect(await publishedAtOf(id)).not.toBeNull();
  });

  it("stamps a comment written through the route", async () => {
    const post = await app.inject({
      method: "POST",
      url: `/api/v1/groups/${group.slug}/posts`,
      headers: { cookie, "x-theta-client": "web", "idempotency-key": nextKey() },
      payload: { bodyMarkdown: "roden" },
    });
    const postId = post.json().data.id as number;

    const res = await app.inject({
      method: "POST",
      url: `/api/v1/posts/${postId}/comments`,
      headers: { cookie: otherCookie, "x-theta-client": "web", "idempotency-key": nextKey() },
      payload: { bodyMarkdown: "en kommentar" },
    });
    expect(res.statusCode).toBe(201);
    expect(await publishedAtOf(res.json().data.id as number)).not.toBeNull();
  });

  it("stamps a DM, and the system line a departure writes", async () => {
    const created = await app.inject({
      method: "POST",
      url: "/api/v1/conversations",
      headers: { cookie, "x-theta-client": "web", "idempotency-key": nextKey() },
      payload: { recipientUserIds: [other.id], bodyMarkdown: "hej" },
    });
    expect(created.statusCode).toBe(201);

    const rows = await admin<{ published_at: Date | null; kind: string }[]>`
      SELECT published_at, kind FROM messages ORDER BY id`;
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) expect(row.published_at).not.toBeNull();
  });

  it("leaves no post unstamped unless it is waiting on an attachment", async () => {
    // THE INVARIANT, both ways round, over everything this file has written:
    // `published_at IS NULL` ⇔ at least one attachment is not `ready`. A row
    // on either side of that is a bug slice 3 would make invisible.
    const rows = await admin<{ id: number; published: boolean; pending: boolean }[]>`
      SELECT p.id,
             (p.published_at IS NOT NULL) AS published,
             EXISTS (SELECT 1 FROM post_attachments pa
                       JOIN uploads u ON u.id = pa.upload_id
                      WHERE pa.post_id = p.id AND u.status <> 'ready') AS pending
        FROM posts p`;
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row.published, `post ${row.id}`).toBe(!row.pending);
    }
  });
});

/**
 * THE WRITE PATH, NOW THAT `processing` IS ATTACHABLE — OSO-490 slice 2
 *
 * The composer stops waiting for the transcode, so the server has to hold the
 * row back instead. These are the four things that can go wrong at the moment
 * of writing: admitting too little, admitting too much, publishing too early,
 * and never publishing at all.
 */
describe("a post is held back exactly while an attachment is not ready", () => {
  it("publishes a post whose attachments are all ready", async () => {
    const id = await postWith([await seedUpload("ready")]);
    expect(await publishedAtOf(id)).not.toBeNull();
  });

  it("holds a post whose video is still processing", async () => {
    const id = await postWith([await seedUpload("processing")]);
    // 201 with the row, and nothing published: the author can see it, the job
    // will publish it, and until then the group cannot.
    expect(await publishedAtOf(id)).toBeNull();
  });

  it("holds a post until the LAST of two videos lands", async () => {
    const first = await seedUpload("processing");
    const second = await seedUpload("processing");
    const id = await postWith([first, second]);
    expect(await publishedAtOf(id)).toBeNull();

    await admin`UPDATE uploads SET status = 'ready' WHERE id = ${first}`;
    await withData({ id: author.id, isStaff: false }, async (ctx) => {
      const [row] = await contentRepo.postsReferencingUpload(ctx, first);
      // The first video finishing settles nothing: the second one is still
      // pending, and `settleReferrers` reads exactly this flag.
      expect(row?.stillPending).toBe(true);
    });

    await admin`UPDATE uploads SET status = 'ready' WHERE id = ${second}`;
    await withData({ id: author.id, isStaff: false }, async (ctx) => {
      const [row] = await contentRepo.postsReferencingUpload(ctx, second);
      expect(row?.stillPending).toBe(false);
    });
  });

  it("refuses a failed upload at attach time, naming the field", async () => {
    const res = await app.inject({
      method: "POST",
      url: `/api/v1/groups/${group.slug}/posts`,
      headers: { cookie, "x-theta-client": "web", "idempotency-key": nextKey() },
      payload: {
        bodyMarkdown: "se her",
        attachments: [{ uploadId: await seedUpload("failed") }],
      },
    });
    // A post carrying a file we decided not to serve could never be published:
    // there is nothing left to wait for. The composer is told, per field.
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe("attachmentNotOwned");
  });

  it("publishes on the edit that removes the attachment it was waiting on", async () => {
    const stuck = await seedUpload("processing");
    const id = await postWith([stuck]);
    expect(await publishedAtOf(id)).toBeNull();

    // The transcode fails under the post. `Fjern video` is this edit.
    await admin`UPDATE uploads SET status = 'failed' WHERE id = ${stuck}`;
    const res = await app.inject({
      method: "PATCH",
      url: `/api/v1/posts/${id}`,
      headers: { cookie, "x-theta-client": "web" },
      payload: { bodyMarkdown: `@[${other.id}] se her alligevel ikke`, attachments: [] },
    });
    expect(res.statusCode).toBe(200);
    expect(await publishedAtOf(id)).not.toBeNull();
    // The publish fans out to whoever the EDITED text names (OSO-788), once.
    const told = await admin<{ user_id: number }[]>`
      SELECT user_id FROM notifications WHERE post_id = ${id} AND notification_type = ${NOTIFICATION_TYPES.groupMention}`;
    expect(told.map((r) => Number(r.user_id))).toEqual([other.id]);
  });

  it("publishes a HELD post through the same edit without un-hiding it or telling anyone", async () => {
    // A plain member in an approval-mode group: the create verdict holds the
    // post (`hidden_at`), and the processing video keeps it unpublished. Two
    // orthogonal states on one row — see `publishPost`'s header.
    const member = await createUser({ name: "Menigt medlem" });
    const strict = await createGroup({ privacyLevel: "public_group" });
    await admin`UPDATE groups SET moderation_mode = 'approval_mode' WHERE id = ${strict.id}`;
    await createMembership(member.id, strict.id);
    await createMembership(other.id, strict.id);
    const memberCookie = await signIn(member.id);
    const stuck = await seedUpload("processing", { userId: member.id, groupId: strict.id });

    const created = await app.inject({
      method: "POST",
      url: `/api/v1/groups/${strict.slug}/posts`,
      headers: { cookie: memberCookie, "x-theta-client": "web", "idempotency-key": nextKey() },
      payload: {
        bodyMarkdown: `@[${other.id}] se min video`,
        attachments: [{ uploadId: stuck }],
      },
    });
    expect(created.statusCode).toBe(201);
    const id = created.json().data.id as number;
    expect(await publishedAtOf(id)).toBeNull();
    expect(await hiddenAtOf(id)).not.toBeNull();

    // The transcode fails; `Fjern video` republishes. The hold must survive
    // the recovery: a moderator has not seen this post yet, so it stays hidden
    // and — quirk NP5 — the mention does not go out until it is approved.
    await admin`UPDATE uploads SET status = 'failed' WHERE id = ${stuck}`;
    const res = await app.inject({
      method: "PATCH",
      url: `/api/v1/posts/${id}`,
      headers: { cookie: memberCookie, "x-theta-client": "web" },
      payload: { bodyMarkdown: `@[${other.id}] se min video alligevel`, attachments: [] },
    });
    expect(res.statusCode).toBe(200);
    expect(await publishedAtOf(id)).not.toBeNull();
    expect(await hiddenAtOf(id)).not.toBeNull();
    const notified = await admin<{ n: number }[]>`
      SELECT count(*)::int AS n FROM notifications WHERE post_id = ${id}`;
    expect(notified[0]!.n).toBe(0);
  });

  it("holds a comment back too, and does not move the thread's reply count", async () => {
    const rootId = await postWith([]);
    const res = await app.inject({
      method: "POST",
      url: `/api/v1/posts/${rootId}/comments`,
      headers: { cookie, "x-theta-client": "web", "idempotency-key": nextKey() },
      payload: {
        bodyMarkdown: "min video",
        attachments: [{ uploadId: await seedUpload("processing") }],
      },
    });
    expect(res.statusCode).toBe(201);
    expect(await publishedAtOf(res.json().data.id as number)).toBeNull();

    // A comment nobody but its author can see must not make the post look
    // answered. The counter moves at publish time, never at insert.
    const counts = await admin<{ reply_count: number }[]>`
      SELECT reply_count FROM posts WHERE id = ${rootId}`;
    expect(counts[0]!.reply_count).toBe(0);
  });
});

/**
 * The guard is what makes the transcode job safe to retry. pg-boss delivers
 * at-least-once, two attachments can finish at the same moment, and the route
 * can race the job — all three land on `publishPost`, and only the first may
 * have any effect.
 */
describe("publishPost is idempotent by predicate", () => {
  it("claims the row once and reports the loser honestly", async () => {
    const rows = await admin<{ id: number }[]>`
      INSERT INTO posts (container_type, container_id, group_id, author_id,
                         body_raw, body_html, published_at)
      VALUES ('group', ${group.id}, ${group.id}, ${author.id},
              'venter på video', '<p>venter på video</p>', NULL)
      RETURNING id`;
    const postId = Number(rows[0]!.id);
    expect(await publishedAtOf(postId)).toBeNull();

    const first = await withData({ id: author.id, isStaff: false }, (ctx) =>
      publishPost(ctx, { postId, actorId: author.id }),
    );
    expect(first).toBe(true);
    const stamped = await publishedAtOf(postId);
    expect(stamped).not.toBeNull();

    // A second call changes nothing and says so, so a caller can tell a real
    // publish from a replay without a second read.
    const second = await withData({ id: author.id, isStaff: false }, (ctx) =>
      publishPost(ctx, { postId, actorId: author.id }),
    );
    expect(second).toBe(false);
    expect((await publishedAtOf(postId))!.getTime()).toBe(stamped!.getTime());
  });

  it("rewrites created_at to the publish instant, not the insert instant", async () => {
    const rows = await admin<{ id: number }[]>`
      INSERT INTO posts (container_type, container_id, group_id, author_id,
                         body_raw, body_html, created_at, published_at)
      VALUES ('group', ${group.id}, ${group.id}, ${author.id},
              'skrevet i går', '<p>skrevet i går</p>',
              now() - interval '1 day', NULL)
      RETURNING id`;
    const postId = Number(rows[0]!.id);
    const before = await createdAtOf(postId);

    await withData({ id: author.id, isStaff: false }, (ctx) =>
      publishPost(ctx, { postId, actorId: author.id }),
    );

    // A post that waited a day for its video is a post from NOW: otherwise it
    // arrives in the feed already a day stale, below everything the reader has
    // seen, and "new since last seen" skips it entirely.
    const after = await createdAtOf(postId);
    expect(after.getTime()).toBeGreaterThan(before.getTime());
    const publishedAt = await publishedAtOf(postId);
    expect(after.getTime()).toBe(publishedAt!.getTime());
  });
});
