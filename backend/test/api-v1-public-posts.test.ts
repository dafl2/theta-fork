import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withData } from "../src/data/context.ts";
import { forgetPublicMedia } from "../src/modules/media/cache.ts";
import { canonicalStorageUrl } from "../src/modules/media/url.ts";
import { originalKey, uploadStore } from "../src/modules/uploads/store.ts";
import { buildServer } from "../src/server.ts";
import {
  admin,
  closeFactories,
  createGroup,
  createMembership,
  createPost,
  createUser,
  uniq,
  type SeededGroup,
  type SeededUser,
} from "./factories.ts";
import { signIn } from "./groups-factories.ts";

/**
 * PUBLIC POSTS IN PRIVATE AND SKJULT GROUPS — OSO-931
 *
 * The probes, for an ANONYMOUS viewer and a SIGNED-IN NON-MEMBER alike:
 *
 *  1. The public post itself is a 200 with its body, its reaction COUNTS and
 *     its comment count — and its files serve.
 *  2. Nothing else widens: its comments (the thread, a comment by id, a
 *     comment's file), a private post in the same group (a 404 byte-identical
 *     to a missing one), the group's timeline, the home feed and search.
 *  3. The RLS backstop admits the root row and nothing hanging below it, and
 *     still refuses a non-member's WRITE on it.
 *  4. Only the author toggles, only where the group allows it — and turning
 *     the group setting off takes every public post back at once.
 */

let app: FastifyInstance;

let author: SeededUser;
let member: SeededUser;
let groupAdmin: SeededUser;
let stranger: SeededUser;

let privateG: SeededGroup;
let skjultG: SeededGroup;
let publicG: SeededGroup;

const TERM = uniq("offentligtord");
const cookies: Record<string, string> = {};
const CLIENT = { "x-theta-client": "theta-test/1.0" };

const get = (url: string, user?: SeededUser | null) =>
  app.inject({
    method: "GET",
    url,
    headers: { ...CLIENT, ...(user ? { cookie: cookies[user.id]! } : {}) },
  });

const post = (url: string, user: SeededUser | null) =>
  app.inject({
    method: "POST",
    url,
    headers: { ...CLIENT, ...(user ? { cookie: cookies[user.id]! } : {}) },
  });

const makePublic = (id: number, user: SeededUser | null) =>
  post(`/api/v1/posts/${id}/make-public`, user);
const makePrivate = (id: number, user: SeededUser | null) =>
  post(`/api/v1/posts/${id}/make-private`, user);

/** A real stored image, attached to `postId`; returns the upload id. */
async function attachImage(postId: number): Promise<number> {
  const bytes = await sharp({
    create: { width: 4, height: 4, channels: 3, background: "#336699" },
  })
    .png()
    .toBuffer();
  const sha1 = createHash("sha1").update(bytes).update(uniq("img")).digest("hex");
  await uploadStore().put(originalKey(sha1, "png"), bytes, "image/png");
  const rows = await admin<{ id: number }[]>`
    INSERT INTO uploads (user_id, sha1, original_filename, url, extension,
                         content_type, filesize, width, height)
    VALUES (${author.id}, ${sha1}, 'billede.png',
            ${canonicalStorageUrl({ sha1, extension: "png" })}, 'png',
            'image/png', ${bytes.byteLength}, 4, 4)
    RETURNING id`;
  const uploadId = Number(rows[0]!.id);
  await admin`
    INSERT INTO post_attachments (post_id, upload_id, position, kind)
    VALUES (${postId}, ${uploadId}, 0, 'image')`;
  return uploadId;
}

/** TRUE when the write was refused by a row-level security policy. */
async function refusedByRls(write: Promise<unknown>): Promise<boolean> {
  try {
    await write;
    return false;
  } catch (error) {
    const e = error as { message?: string; cause?: { message?: string } };
    return /row-level security/.test(`${e.cause?.message ?? ""} ${e.message ?? ""}`);
  }
}

/** A root post in `group`, made public by its author through the route. */
async function publicPostIn(group: SeededGroup): Promise<number> {
  const id = await createPost({
    groupId: group.id,
    authorId: author.id,
    bodyRaw: `Kom til loppemarked ${TERM}`,
  });
  const res = await makePublic(id, author);
  expect(res.statusCode).toBe(200);
  return id;
}

beforeAll(async () => {
  app = await buildServer();
  await app.ready();

  author = await createUser({ name: "Forfatter" });
  member = await createUser({ name: "Medlem" });
  groupAdmin = await createUser({ name: "Gruppeadmin" });
  stranger = await createUser({ name: "Fremmed" });

  privateG = await createGroup({ privacyLevel: "private_group" });
  skjultG = await createGroup({ privacyLevel: "secret_group" });
  publicG = await createGroup({ privacyLevel: "public_group" });
  for (const g of [privateG, skjultG, publicG]) {
    await createMembership(author.id, g.id, { role: "member" });
    await createMembership(member.id, g.id, { role: "member" });
    await createMembership(groupAdmin.id, g.id, { role: "admin" });
  }
  for (const user of [author, member, groupAdmin, stranger]) {
    cookies[user.id] = await signIn(user.id);
  }
});

afterAll(async () => {
  await app.close();
  await closeFactories();
});

describe.each([
  ["a private group", () => privateG],
  ["a Skjult group", () => skjultG],
])("a public post in %s", (_label, groupOf) => {
  let pub: number;
  let comment: number;
  let privatePost: number;

  beforeAll(async () => {
    const group = groupOf();
    pub = await publicPostIn(group);
    comment = await createPost({
      groupId: group.id,
      authorId: member.id,
      bodyRaw: "Kun for medlemmer",
      parentId: pub,
    });
    await admin`UPDATE posts SET reply_count = 1 WHERE id = ${pub}`;
    await admin`
      INSERT INTO reactions (post_id, user_id, emoji)
      VALUES (${pub}, ${member.id}, '❤️')`;
    privatePost = await createPost({
      groupId: group.id,
      authorId: author.id,
      bodyRaw: `Hemmeligt ${TERM}`,
    });
  });

  for (const who of ["anonymous", "a signed-in non-member"] as const) {
    const viewer = () => (who === "anonymous" ? null : stranger);

    it(`opens for ${who}: body, reaction counts, comment count, no toggles`, async () => {
      const res = await get(`/api/v1/posts/${pub}`, viewer());
      expect(res.statusCode).toBe(200);
      const data = res.json().data;
      expect(data.bodyHtml).toContain("loppemarked");
      expect(data.isPublic).toBe(true);
      expect(data.replyCount).toBe(1);
      expect(data.reactions.counts).toEqual(
        expect.arrayContaining([expect.objectContaining({ emoji: "❤️", count: 1 })]),
      );
      expect(data.can).toMatchObject({
        react: false,
        comment: false,
        makePublic: false,
        makePrivate: false,
      });
    });

    it(`keeps its comments from ${who}`, async () => {
      expect((await get(`/api/v1/posts/${pub}/comments`, viewer())).statusCode).toBe(404);
      expect((await get(`/api/v1/posts/${comment}`, viewer())).statusCode).toBe(404);
    });

    it(`answers ${who} a private post in the same group exactly like a missing one`, async () => {
      const hidden = await get(`/api/v1/posts/${privatePost}`, viewer());
      const missing = await get(`/api/v1/posts/987654321`, viewer());
      expect(hidden.statusCode).toBe(404);
      // Byte-identical but for the request id every response carries.
      const strip = (body: string) => body.replace(/"requestId":"[^"]*"/, "");
      expect(strip(hidden.body)).toBe(strip(missing.body));
    });

    it(`lists it nowhere for ${who}: group timeline, search, link preview of a private post`, async () => {
      const timeline = await get(`/api/v1/groups/${groupOf().id}/posts`, viewer());
      expect(timeline.statusCode).toBe(404);

      const search = await get(`/api/v1/search?q=${TERM}`, viewer());
      if (search.statusCode === 200) {
        const posts = search
          .json()
          .data.filter((hit: { resultType: string }) => hit.resultType === "post");
        expect(posts).toEqual([]);
      } else {
        expect(search.statusCode).toBe(401);
      }

      const preview = await get(
        `/api/v1/link-previews?url=${encodeURIComponent(`/opslag/${pub}`)}`,
        viewer(),
      );
      expect(preview.json().data).toMatchObject({ kind: "post", id: pub, isPublic: true });
      const privatePreview = await get(
        `/api/v1/link-previews?url=${encodeURIComponent(`/opslag/${privatePost}`)}`,
        viewer(),
      );
      expect(privatePreview.json().data?.kind).not.toBe("post");
    });
  }

  it("is not in a signed-in non-member's home feed", async () => {
    const res = await get(`/api/v1/feed`, stranger);
    expect(res.statusCode).toBe(200);
    const ids = res.json().data.map((card: { id: number }) => card.id);
    expect(ids).not.toContain(pub);
  });

  it("shows members the badge and its author the way back", async () => {
    const asMember = (await get(`/api/v1/posts/${pub}`, member)).json().data;
    expect(asMember.isPublic).toBe(true);
    expect(asMember.can).toMatchObject({ makePublic: false, makePrivate: false });
    const asAuthor = (await get(`/api/v1/posts/${pub}`, author)).json().data;
    expect(asAuthor.can).toMatchObject({ makePublic: false, makePrivate: true });
  });
});

describe("files", () => {
  it("serves a public post's image to anybody, and never its comment's", async () => {
    const pub = await publicPostIn(privateG);
    const comment = await createPost({
      groupId: privateG.id,
      authorId: member.id,
      bodyRaw: "Billede til medlemmer",
      parentId: pub,
    });
    await attachImage(pub);
    const commentUpload = await attachImage(comment);
    forgetPublicMedia();

    const data = (await get(`/api/v1/posts/${pub}`)).json().data;
    const url: string = data.attachments[0].url;
    // Public tier: an address with no credential on it.
    expect(url).not.toContain("sig=");
    expect((await get(url)).statusCode).toBe(200);

    const commentBytes = await get(`/api/v1/media/${commentUpload}/full`);
    expect(commentBytes.statusCode).toBe(404);

    // Private again: the same unsigned address stops serving.
    expect((await makePrivate(pub, author)).statusCode).toBe(200);
    expect((await get(url)).statusCode).toBe(404);
  });
});

describe("the RLS backstop", () => {
  it("admits the public root row to a non-member and nothing below it", async () => {
    const pub = await publicPostIn(privateG);
    const comment = await createPost({
      groupId: privateG.id,
      authorId: member.id,
      bodyRaw: "Svar",
      parentId: pub,
    });
    const privatePost = await createPost({
      groupId: privateG.id,
      authorId: author.id,
      bodyRaw: "Lukket",
    });
    await admin`INSERT INTO reactions (post_id, user_id, emoji) VALUES (${comment}, ${member.id}, '👍')`;

    for (const id of [null, stranger.id]) {
      const rows = await withData({ id, isStaff: false }, (ctx) =>
        ctx.tx.execute<{ id: string | number }>(
          sql`SELECT id FROM posts WHERE id IN (${pub}, ${comment}, ${privatePost})`,
        ),
      );
      expect([...rows].map((r) => Number(r.id))).toEqual([pub]);

      const reactions = await withData({ id, isStaff: false }, (ctx) =>
        ctx.tx.execute(sql`SELECT id FROM reactions WHERE post_id = ${comment}`),
      );
      expect([...reactions]).toEqual([]);
    }
  });

  it("refuses a non-member's write on it", async () => {
    const pub = await publicPostIn(privateG);
    const uploadRows = await admin<{ id: number }[]>`
      INSERT INTO uploads (user_id, sha1, original_filename, url, extension,
                           content_type, filesize)
      VALUES (${stranger.id}, ${uniq("sha")}, 'x.png', ${`/uploads/${uniq("x")}.png`},
              'png', 'image/png', 1)
      RETURNING id`;
    const uploadId = Number(uploadRows[0]!.id);

    expect(
      await refusedByRls(
        withData({ id: stranger.id, isStaff: false }, (ctx) =>
          ctx.tx.execute(
            sql`INSERT INTO reactions (post_id, user_id, emoji) VALUES (${pub}, ${stranger.id}, '👍')`,
          ),
        ),
      ),
    ).toBe(true);

    // The restrictive policy: `post_attachments_all` alone now admits it,
    // because its subquery on `posts` sees the public row.
    expect(
      await refusedByRls(
        withData({ id: stranger.id, isStaff: false }, (ctx) =>
          ctx.tx.execute(
            sql`INSERT INTO post_attachments (post_id, upload_id, position, kind)
                VALUES (${pub}, ${uploadId}, 5, 'image')`,
          ),
        ),
      ),
    ).toBe(true);

    await expect(
      withData({ id: stranger.id, isStaff: false }, (ctx) =>
        ctx.tx.execute(sql`UPDATE posts SET body_raw = 'overtaget' WHERE id = ${pub}`),
      ),
    ).resolves.toBeDefined();
    const [row] = await admin<{ body_raw: string }[]>`SELECT body_raw FROM posts WHERE id = ${pub}`;
    expect(row!.body_raw).not.toBe("overtaget");
  });
});

describe("POST /posts/{id}/make-public and /make-private", () => {
  it("is the author's alone", async () => {
    const id = await createPost({ groupId: privateG.id, authorId: author.id, bodyRaw: "Mit" });

    expect((await makePublic(id, null)).statusCode).toBe(401);
    // Not readable to a stranger yet: the same 404 every read gives them.
    expect((await makePublic(id, stranger)).statusCode).toBe(404);
    expect((await makePublic(id, member)).statusCode).toBe(403);
    // An admin cannot make somebody else's words public.
    expect((await makePublic(id, groupAdmin)).statusCode).toBe(403);
    const asAdmin = (await get(`/api/v1/posts/${id}`, groupAdmin)).json().data;
    expect(asAdmin.can.makePublic).toBe(false);

    const asAuthor = (await get(`/api/v1/posts/${id}`, author)).json().data;
    expect(asAuthor.can.makePublic).toBe(true);
    const made = await makePublic(id, author);
    expect(made.statusCode).toBe(200);
    expect(made.json().data).toMatchObject({
      isPublic: true,
      can: { makePublic: false, makePrivate: true },
    });
    expect((await makePublic(id, author)).statusCode).toBe(409);

    // Now readable, still not theirs to change.
    expect((await makePrivate(id, stranger)).statusCode).toBe(403);
    expect((await makePrivate(id, member)).statusCode).toBe(403);

    expect((await makePrivate(id, author)).statusCode).toBe(200);
    expect((await makePrivate(id, author)).statusCode).toBe(409);
    expect((await get(`/api/v1/posts/${id}`)).statusCode).toBe(404);
  });

  it("refuses a comment, and a post in a public group", async () => {
    const root = await createPost({ groupId: privateG.id, authorId: author.id, bodyRaw: "Rod" });
    const reply = await createPost({
      groupId: privateG.id,
      authorId: author.id,
      bodyRaw: "Svar",
      parentId: root,
    });
    expect((await makePublic(reply, author)).statusCode).toBe(404);
    const replyDoc = (await get(`/api/v1/posts/${reply}`, author)).json().data;
    expect(replyDoc.can.makePublic).toBe(false);

    const open = await createPost({ groupId: publicG.id, authorId: author.id, bodyRaw: "Åbent" });
    expect((await makePublic(open, author)).statusCode).toBe(409);
    const openDoc = (await get(`/api/v1/posts/${open}`, author)).json().data;
    expect(openDoc).toMatchObject({ isPublic: false, can: { makePublic: false } });
  });

  it("keeps an anonymous post anonymous", async () => {
    const id = await createPost({ groupId: privateG.id, authorId: author.id, bodyRaw: "Anonymt" });
    await admin`UPDATE posts SET is_anonymous = true WHERE id = ${id}`;
    expect((await makePublic(id, author)).statusCode).toBe(200);
    const data = (await get(`/api/v1/posts/${id}`)).json().data;
    expect(data.author).toBeNull();
    expect(JSON.stringify(data)).not.toContain("Forfatter");
  });
});

describe("the group setting", () => {
  it("is on by default, off refuses the toggle, and off takes every public post back", async () => {
    const group = await createGroup({ privacyLevel: "private_group" });
    await createMembership(author.id, group.id, { role: "member" });
    await createMembership(groupAdmin.id, group.id, { role: "admin" });
    const pub = await publicPostIn(group);
    const other = await createPost({ groupId: group.id, authorId: author.id, bodyRaw: "Andet" });

    const before = (await get(`/api/v1/groups/${group.id}`, groupAdmin)).json().data;
    expect(before.allowPublicPosts).toBe(true);

    const off = await app.inject({
      method: "PATCH",
      url: `/api/v1/groups/${group.id}`,
      headers: { ...CLIENT, cookie: cookies[groupAdmin.id]! },
      payload: { allowPublicPosts: false },
    });
    expect(off.statusCode).toBe(200);
    expect(off.json().data.allowPublicPosts).toBe(false);

    expect((await get(`/api/v1/posts/${pub}`)).statusCode).toBe(404);
    expect((await get(`/api/v1/posts/${pub}`, stranger)).statusCode).toBe(404);
    // Not public, but the stored flag would revive it: the author may still
    // clear it (review M1) — and is not offered making it public again.
    const asAuthor = (await get(`/api/v1/posts/${pub}`, author)).json().data;
    expect(asAuthor).toMatchObject({
      isPublic: false,
      can: { makePublic: false, makePrivate: true },
    });
    expect((await makePublic(other, author)).statusCode).toBe(403);

    // Back on: the author's choice was never erased.
    await admin`UPDATE groups SET allow_public_posts = true WHERE id = ${group.id}`;
    expect((await get(`/api/v1/posts/${pub}`)).statusCode).toBe(200);
  });
});

describe("review round 1", () => {
  it("H1: an author who has LEFT the group can still take the post private", async () => {
    const group = await createGroup({ privacyLevel: "private_group" });
    const leaver = await createUser({ name: "Tidligere medlem" });
    cookies[leaver.id] = await signIn(leaver.id);
    await createMembership(leaver.id, group.id, { role: "member" });
    const id = await createPost({ groupId: group.id, authorId: leaver.id, bodyRaw: "Farvel" });
    expect((await makePublic(id, leaver)).statusCode).toBe(200);
    await admin`DELETE FROM memberships WHERE user_id = ${leaver.id} AND group_id = ${group.id}`;

    const asLeaver = (await get(`/api/v1/posts/${id}`, leaver)).json().data;
    expect(asLeaver.can).toMatchObject({ makePrivate: true, makePublic: false });

    const res = await makePrivate(id, leaver);
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toMatchObject({ isPublic: false, can: { makePrivate: false } });
    const [row] = await admin<{ is_public: boolean }[]>`SELECT is_public FROM posts WHERE id = ${id}`;
    expect(row!.is_public).toBe(false);
    expect((await get(`/api/v1/posts/${id}`)).statusCode).toBe(404);
    expect((await get(`/api/v1/posts/${id}`, leaver)).statusCode).toBe(404);
  });

  it("H1: a non-author outside the group still cannot", async () => {
    const pub = await publicPostIn(privateG);
    expect((await makePrivate(pub, stranger)).statusCode).toBe(403);
    const priv = await createPost({ groupId: privateG.id, authorId: author.id, bodyRaw: "Lukket" });
    expect((await makePrivate(priv, stranger)).statusCode).toBe(404);
    const [row] = await admin<{ is_public: boolean }[]>`SELECT is_public FROM posts WHERE id = ${pub}`;
    expect(row!.is_public).toBe(true);
  });

  it("M1: going private while the setting is off stops the revival", async () => {
    const group = await createGroup({ privacyLevel: "private_group" });
    await createMembership(author.id, group.id, { role: "member" });
    const pub = await publicPostIn(group);
    await admin`UPDATE groups SET allow_public_posts = false WHERE id = ${group.id}`;
    expect((await makePrivate(pub, author)).statusCode).toBe(200);
    await admin`UPDATE groups SET allow_public_posts = true WHERE id = ${group.id}`;
    expect((await get(`/api/v1/posts/${pub}`)).statusCode).toBe(404);
  });

  it("M1: and so does going private while the group is public", async () => {
    const group = await createGroup({ privacyLevel: "private_group" });
    await createMembership(author.id, group.id, { role: "member" });
    const pub = await publicPostIn(group);
    await admin`UPDATE groups SET privacy_level = 'public_group' WHERE id = ${group.id}`;
    const doc = (await get(`/api/v1/posts/${pub}`, author)).json().data;
    expect(doc).toMatchObject({ isPublic: false, can: { makePrivate: true } });
    expect((await makePrivate(pub, author)).statusCode).toBe(200);
    await admin`UPDATE groups SET privacy_level = 'private_group' WHERE id = ${group.id}`;
    expect((await get(`/api/v1/posts/${pub}`)).statusCode).toBe(404);
  });

  it("L1: an outsider's document does not move when members comment", async () => {
    const pub = await publicPostIn(privateG);
    const first = (await get(`/api/v1/posts/${pub}`)).json();
    await admin`UPDATE posts SET bumped_at = now() + interval '1 hour' WHERE id = ${pub}`;
    const second = (await get(`/api/v1/posts/${pub}`)).json();
    expect(second.data.bumpedAt).toBe(second.data.publishedAt);
    expect(second.meta.state).toBe(first.meta.state);
    // A member still sees the bump.
    const asMember = (await get(`/api/v1/posts/${pub}`, member)).json().data;
    expect(asMember.bumpedAt).not.toBe(asMember.publishedAt);
  });

  it("L2: a held public post's files are not served", async () => {
    const pub = await publicPostIn(privateG);
    await attachImage(pub);
    forgetPublicMedia();
    const url: string = (await get(`/api/v1/posts/${pub}`)).json().data.attachments[0].url;
    expect((await get(url)).statusCode).toBe(200);
    await admin`UPDATE posts SET hidden_at = now() WHERE id = ${pub}`;
    forgetPublicMedia();
    expect((await get(`/api/v1/posts/${pub}`)).statusCode).toBe(404);
    expect((await get(url)).statusCode).toBe(404);
  });
});

/**
 * A card's badge and menu come from the listing, and the listing is polled
 * with `?ifChanged=` — so a flip that moves no mark leaves the card as it was
 * until a hard reload (Niels, 2026-10-06, on a dev box). Both listings.
 */
describe("?ifChanged= sees a post go public and back", () => {
  it("moves the group listing's and the home feed's state on every flip, and on the group setting", async () => {
    const group = await createGroup({ privacyLevel: "private_group" });
    await createMembership(author.id, group.id, { role: "member" });
    await createMembership(member.id, group.id, { role: "member" });
    await createMembership(groupAdmin.id, group.id, { role: "admin" });
    const id = await createPost({ groupId: group.id, authorId: author.id, bodyRaw: "Snart offentligt" });

    const states = async () => {
      const listing = await get(`/api/v1/groups/${group.id}/posts`, member);
      const feed = await get(`/api/v1/feed`, member);
      expect(listing.statusCode).toBe(200);
      expect(feed.statusCode).toBe(200);
      return [listing.json().meta.state as string, feed.json().meta.state as string];
    };
    let previous = await states();
    const moved = async (what: string) => {
      const next = await states();
      expect(next[0], `group listing: ${what}`).not.toBe(previous[0]);
      expect(next[1], `home feed: ${what}`).not.toBe(previous[1]);
      previous = next;
    };

    expect((await makePublic(id, author)).statusCode).toBe(200);
    await moved("making it public");
    expect((await makePrivate(id, author)).statusCode).toBe(200);
    await moved("making it private again");

    expect((await makePublic(id, author)).statusCode).toBe(200);
    await moved("making it public once more");
    const off = await app.inject({
      method: "PATCH",
      url: `/api/v1/groups/${group.id}`,
      headers: { ...CLIENT, cookie: cookies[groupAdmin.id]! },
      payload: { allowPublicPosts: false },
    });
    expect(off.statusCode).toBe(200);
    await moved("the group turning public posts off");

    const card = (await get(`/api/v1/groups/${group.id}/posts`, member)).json().data.find((r: { id: number }) => r.id === id);
    expect(card.isPublic).toBe(false);
  });
});
