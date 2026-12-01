import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildServer } from "../src/server.ts";
import { withData } from "../src/data/context.ts";
import { contentRepo } from "../src/data/index.ts";
import {
  closeFactories,
  createGroup,
  createMembership,
  createUser,
  type SeededGroup,
  type SeededUser,
} from "./factories.ts";
import { signIn, updateGroupRow } from "./groups-factories.ts";

/**
 * "FORFATTER TIL OPSLAGET" — OSO-1663.
 *
 * `byAnonymousPostAuthor` marks an ANONYMOUS comment by the author of the
 * ANONYMOUS post it sits under, for every reader, on every read a comment is
 * drawn from: the thread, a comment's own replies, the write's answer and the
 * feed card's preview. Never a named comment by that author, and never under
 * a named post.
 */

let app: FastifyInstance;
let writer: SeededUser;
let commenter: SeededUser;
let reader: SeededUser;
let moderator: SeededUser;
let group: SeededGroup;
const cookies: Record<string, string> = {};

const CLIENT = { "x-theta-client": "theta-test/1.0" };

const get = (url: string, user: SeededUser) =>
  app.inject({ method: "GET", url, headers: { cookie: cookies[user.id]! } });

const send = (method: "POST" | "DELETE", url: string, user: SeededUser, payload: Record<string, unknown> = {}) =>
  app.inject({
    method,
    url,
    headers: { ...CLIENT, cookie: cookies[user.id]!, "idempotency-key": randomUUID() },
    ...(method === "POST" ? { payload } : {}),
  });

async function write(url: string, user: SeededUser, payload: Record<string, unknown>) {
  const res = await send("POST", url, user, payload);
  expect(res.statusCode).toBe(201);
  return res.json().data as WireComment & { id: number };
}

interface WireComment {
  id: number;
  state?: string;
  author: unknown;
  isAnonymous: boolean;
  byAnonymousPostAuthor?: boolean;
}

const post = async (isAnonymous: boolean) =>
  (await write(`/api/v1/groups/${group.id}/posts`, writer, { bodyMarkdown: "Et opslag", isAnonymous })).id;
const comment = (parentId: number, user: SeededUser, isAnonymous: boolean) =>
  write(`/api/v1/posts/${parentId}/comments`, user, { bodyMarkdown: "En kommentar", isAnonymous });

const marked = (rows: WireComment[]) =>
  Object.fromEntries(rows.map((c) => [c.id, c.byAnonymousPostAuthor]));

beforeAll(async () => {
  app = await buildServer();
  await app.ready();
  writer = await createUser({ name: "Petra Skribent" });
  commenter = await createUser({ name: "Kurt Kommentar" });
  reader = await createUser({ name: "Rie Læser" });
  moderator = await createUser({ name: "Mads Moderator" });
  for (const user of [writer, commenter, reader, moderator]) cookies[user.id] = await signIn(user.id);
  group = await createGroup({ privacyLevel: "private_group" });
  for (const user of [writer, commenter, reader]) await createMembership(user.id, group.id);
  await createMembership(moderator.id, group.id, { role: "moderator" });
  await updateGroupRow(group.id, { allow_anonymous_posts: true });
});

afterAll(async () => {
  await app.close();
  await closeFactories();
});

describe("byAnonymousPostAuthor", () => {
  it("marks the anonymous author's anonymous comments under their anonymous post, and nothing else", async () => {
    const postId = await post(true);
    const own = await comment(postId, writer, true);
    const named = await comment(postId, writer, false);
    const other = await comment(postId, commenter, true);
    const reply = await comment(other.id, writer, true);
    // Two levels down: still walked up to the post.
    const deep = await comment(reply.id, writer, true);

    // The write answers with it, so the author's own comment lands marked.
    expect(own.byAnonymousPostAuthor).toBe(true);
    expect(reply.byAnonymousPostAuthor).toBe(true);
    expect(deep.byAnonymousPostAuthor).toBe(true);
    expect(named.byAnonymousPostAuthor).toBe(false);

    const expected = { [own.id]: true, [named.id]: false, [other.id]: false, [reply.id]: true, [deep.id]: true };
    // The whole thread, as any member reads it.
    const thread = await get(`/api/v1/posts/${postId}/comments`, reader);
    expect(thread.statusCode).toBe(200);
    expect(marked(thread.json().data)).toEqual(expected);
    // One comment's replies (#50): the root is walked up to, not assumed.
    const replies = await get(`/api/v1/posts/${other.id}/comments`, reader);
    expect(marked(replies.json().data)).toEqual({ [reply.id]: true, [deep.id]: true });
    // The feed card's preview.
    const feed = await get(`/api/v1/groups/${group.id}/posts`, reader);
    const card = (feed.json().data as { id: number; comments: WireComment[] }[]).find((c) => c.id === postId)!;
    // The preview is bounded; whatever it holds agrees with the thread.
    expect(card.comments.length).toBeGreaterThan(0);
    for (const c of card.comments) expect(c.byAnonymousPostAuthor).toBe(expected[c.id]);

    // The chip names nobody: the marked comment carries no trace of who.
    const ownRow = (thread.json().data as WireComment[]).find((c) => c.id === own.id)!;
    expect(ownRow.author).toBeNull();
    const text = JSON.stringify(ownRow);
    expect(text).not.toContain("Petra");
    expect(text).not.toContain(`"${writer.id}"`);
    expect(text).not.toContain(`:${writer.id},`);
  });

  it("is false for the author's anonymous comment under their NAMED post", async () => {
    const postId = await post(false);
    const own = await comment(postId, writer, true);
    expect(own.byAnonymousPostAuthor).toBe(false);
    const thread = await get(`/api/v1/posts/${postId}/comments`, reader);
    expect(marked(thread.json().data)).toEqual({ [own.id]: false });
  });

  it("is false on a deleted comment kept as a tombstone", async () => {
    const postId = await post(true);
    const own = await comment(postId, writer, true);
    await comment(own.id, commenter, false);
    expect((await send("DELETE", `/api/v1/posts/${own.id}`, writer)).statusCode).toBeLessThan(300);
    const thread = (await get(`/api/v1/posts/${postId}/comments`, reader)).json().data as WireComment[];
    const tombstone = thread.find((c) => c.id === own.id)!;
    expect(tombstone.state).toBe("removed");
    expect(tombstone.byAnonymousPostAuthor).toBe(false);
  });

  it("travels with a flagged comment into the moderation queue, and never marks the post itself", async () => {
    const postId = await post(true);
    const own = await comment(postId, writer, true);
    for (const id of [own.id, postId]) {
      expect((await send("POST", `/api/v1/posts/${id}/flags`, reader)).statusCode).toBe(201);
    }
    const queue = (await get(`/api/v1/groups/${group.slug}/flags?status=all`, moderator)).json().data as {
      content: { state: string; comment?: WireComment } | null;
    }[];
    const flagged = queue.find((f) => f.content?.state === "comment" && f.content.comment?.id === own.id);
    expect(flagged?.content?.comment?.byAnonymousPostAuthor).toBe(true);

    // The root post is its own root: the read's guard keeps it from answering for itself.
    const rows = await withData({ id: moderator.id, isStaff: false }, (ctx) =>
      contentRepo.hydrateFlaggedContent(ctx, [postId, own.id]),
    );
    expect(rows.get(postId)?.byAnonymousPostAuthor).toBe(false);
    expect(rows.get(own.id)?.byAnonymousPostAuthor).toBe(true);
  });
});
