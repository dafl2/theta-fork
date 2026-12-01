import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MAX_PARTICIPANTS } from "../src/data/dms.ts";
import { buildServer } from "../src/server.ts";
import {
  admin,
  closeFactories,
  createGroup,
  createMembership,
  createPost,
  createUser,
  type SeededGroup,
  type SeededUser,
} from "./factories.ts";
import { api, signIn } from "./groups-factories.ts";

/**
 * "SKRIV TIL DELTAGERNE" — `GET /posts/{id}/participants` (OSO-1047)
 *
 * The set is the post's author and its commenters at any depth, once each, in
 * the order they took part — without the viewer, anyone anonymous, anyone the
 * viewer blocked, anyone who is no longer an active member, and bots. What it
 * returns must be a set `POST /conversations` accepts, and a conversation with
 * exactly that set is offered instead of a new one.
 */

let app: FastifyInstance;
let group: SeededGroup;
let privateG: SeededGroup;
let viewer: SeededUser;
let author: SeededUser;
let early: SeededUser;
let late: SeededUser;
let replier: SeededUser;
let anon: SeededUser;
let blockedByViewer: SeededUser;
let blocksViewer: SeededUser;
let leaver: SeededUser;
let bot: SeededUser;
let deletedComment: SeededUser;
let stranger: SeededUser;
const cookies: Record<number, string> = {};

const participants = (postId: number, user: SeededUser | null) =>
  api(app, { method: "GET", url: `/api/v1/posts/${postId}/participants`, cookie: user ? cookies[user.id] : undefined });

/** `GET /posts/{id}/participants`, and the two other answers these tests read. */
type Participants = { data: { users: { id: number }[]; total: number; conversationId: number | null } };
type Created = { data: { id: number } };
type Refused = { error: { message: string } };

const comment = (postId: number, user: SeededUser) =>
  createPost({ groupId: group.id, authorId: user.id, bodyRaw: "En kommentar", parentId: postId });

async function member(name: string, g: SeededGroup = group, opts: { isBot?: boolean } = {}): Promise<SeededUser> {
  const user = await createUser({ name, ...opts });
  await createMembership(user.id, g.id);
  cookies[user.id] = await signIn(user.id);
  return user;
}

beforeAll(async () => {
  app = await buildServer();
  await app.ready();
  group = await createGroup({ privacyLevel: "public_group" });
  privateG = await createGroup({ privacyLevel: "private_group" });

  viewer = await member("Vera Viewer");
  author = await member("Aksel Author");
  early = await member("Erik Early");
  late = await member("Lise Late");
  replier = await member("Rasmus Replier");
  anon = await member("Anne Anonym");
  blockedByViewer = await member("Bent Blokeret");
  blocksViewer = await member("Birthe Blokerer");
  leaver = await member("Lars Leaver");
  bot = await member("Bot", group, { isBot: true });
  deletedComment = await member("Dorte Deleted");
  stranger = await createUser({ name: "Frida Fremmed" });
  cookies[stranger.id] = await signIn(stranger.id);

  await admin`INSERT INTO dm_blocks (user_id, blocked_user_id) VALUES (${viewer.id}, ${blockedByViewer.id})`;
  await admin`INSERT INTO dm_blocks (user_id, blocked_user_id) VALUES (${blocksViewer.id}, ${viewer.id})`;
});

afterAll(async () => {
  await app.close();
  await closeFactories();
});

describe("GET /posts/{id}/participants", () => {
  it("is the author and every commenter once, in order — never the viewer, anyone anonymous, blocked by the viewer, gone or a bot", async () => {
    const postId = await createPost({ groupId: group.id, authorId: author.id, bodyRaw: "Opslaget" });
    const first = await comment(postId, early);
    await comment(postId, viewer);
    await comment(first, replier); // a reply, one level down
    await comment(postId, early); // twice is once
    const anonymous = await comment(postId, anon);
    await admin`UPDATE posts SET is_anonymous = true WHERE id = ${anonymous}`;
    await comment(postId, blockedByViewer);
    await comment(postId, blocksViewer);
    await comment(postId, leaver);
    await admin`UPDATE memberships SET status = 'expelled' WHERE user_id = ${leaver.id} AND group_id = ${group.id}`;
    await comment(postId, bot);
    const gone = await comment(postId, deletedComment);
    await admin`UPDATE posts SET deleted_at = now() WHERE id = ${gone}`;
    await comment(postId, late);

    const res = await participants(postId, viewer);
    expect(res.statusCode).toBe(200);
    const data = res.json<Participants>().data;
    // Someone who blocked the viewer stays: leaving them out would tell.
    expect(data.users.map((u) => u.id)).toEqual([
      author.id,
      early.id,
      replier.id,
      blocksViewer.id,
      late.id,
    ]);
    expect(data.total).toBe(5);
    expect(data.conversationId).toBeNull();

    // The set is one `POST /conversations` accepts.
    const created = await api(app, {
      method: "POST",
      url: "/api/v1/conversations",
      cookie: cookies[viewer.id],
      payload: { recipientUserIds: data.users.map((u) => u.id), bodyMarkdown: "Hej alle" },
    });
    expect(created.statusCode).toBe(201);
  });

  it("never names an anonymous post's author", async () => {
    const postId = await createPost({ groupId: group.id, authorId: anon.id, bodyRaw: "Anonymt" });
    await admin`UPDATE posts SET is_anonymous = true WHERE id = ${postId}`;
    await comment(postId, early);

    const res = await participants(postId, viewer);
    expect(res.json<Participants>().data.users.map((u) => u.id)).toEqual([early.id]);
  });

  it("offers the conversation the viewer already has with exactly that set", async () => {
    const postId = await createPost({ groupId: group.id, authorId: author.id, bodyRaw: "Genbrug" });
    await comment(postId, early);

    const subset = await api(app, {
      method: "POST",
      url: "/api/v1/conversations",
      cookie: cookies[viewer.id],
      payload: { recipientUserIds: [author.id], bodyMarkdown: "Kun dig" },
    });
    expect(subset.statusCode).toBe(201);
    const superset = await api(app, {
      method: "POST",
      url: "/api/v1/conversations",
      cookie: cookies[viewer.id],
      payload: { recipientUserIds: [author.id, early.id, late.id], bodyMarkdown: "Os fire" },
    });
    expect(superset.statusCode).toBe(201);
    expect((await participants(postId, viewer)).json<Participants>().data.conversationId).toBeNull();

    const exact = await api(app, {
      method: "POST",
      url: "/api/v1/conversations",
      cookie: cookies[viewer.id],
      payload: { recipientUserIds: [early.id, author.id], bodyMarkdown: "Os tre" },
    });
    expect(exact.statusCode).toBe(201);
    expect((await participants(postId, viewer)).json<Participants>().data.conversationId).toBe(exact.json<Created>().data.id);

    // Not once the viewer has left it.
    await api(app, { method: "POST", url: `/api/v1/conversations/${exact.json<Created>().data.id}/leave`, cookie: cookies[viewer.id] });
    expect((await participants(postId, viewer)).json<Participants>().data.conversationId).toBeNull();
  });

  it(`stops at ${MAX_PARTICIPANTS - 1} and says how many there were`, async () => {
    const big = await createGroup({ privacyLevel: "public_group" });
    await createMembership(viewer.id, big.id);
    const postId = await createPost({ groupId: big.id, authorId: viewer.id, bodyRaw: "Stort" });
    const people = await Promise.all(
      Array.from({ length: MAX_PARTICIPANTS + 1 }, (_, i) => createUser({ name: `Person ${i}` })),
    );
    for (const p of people) {
      await createMembership(p.id, big.id);
      await createPost({ groupId: big.id, authorId: p.id, bodyRaw: "Mig", parentId: postId });
    }

    const data = (await participants(postId, viewer)).json<Participants>().data;
    expect(data.users).toHaveLength(MAX_PARTICIPANTS - 1);
    expect(data.total).toBe(MAX_PARTICIPANTS + 1);
    expect(data.users[0]?.id).toBe(people[0]!.id);
  });

  it("is a 422 when there is nobody to write to", async () => {
    const postId = await createPost({ groupId: group.id, authorId: viewer.id, bodyRaw: "Kun mig" });
    const res = await participants(postId, viewer);
    expect(res.statusCode).toBe(422);
    expect(res.json<Refused>().error.message).toMatch(/ingen andre/);
  });

  it("refuses anyone who is not an active member", async () => {
    const postId = await createPost({ groupId: group.id, authorId: author.id, bodyRaw: "Offentligt" });
    // A public group's post is readable, so it is the membership that refuses.
    expect((await participants(postId, stranger)).statusCode).toBe(403);
    expect((await participants(postId, null)).statusCode).toBe(401);

    const hidden = await createPost({ groupId: privateG.id, authorId: author.id, bodyRaw: "Privat" });
    expect((await participants(hidden, stranger)).statusCode).toBe(404);
  });
});
