import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { renderBody, renderMarkdown } from "../src/lib/markdown.ts";
import { buildServer } from "../src/server.ts";
import { audit, backfill } from "../tools/body-blocks/backfill.ts";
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
import { openStoredMessage } from "./dm-crypto-helpers.ts";

/**
 * OSO-777 — every write path stores `body_blocks` beside `body_html`, every
 * shape that carries `bodyHtml` for a post, comment or message carries the
 * blocks, the author-delete scrub erases them, and the backfill fills the rows
 * written before any of that — once.
 */

let app: FastifyInstance;
let author: SeededUser;
let peer: SeededUser;
let group: SeededGroup;
const cookies = new Map<number, string>();

beforeAll(async () => {
  app = await buildServer();
  await app.ready();
  author = await createUser({ name: "Anna Holm" });
  peer = await createUser({ name: "Bo Berg" });
  group = await createGroup({ privacyLevel: "public_group", slug: uniq("blokke") });
  await createMembership(author.id, group.id, { role: "moderator" });
  await createMembership(peer.id, group.id);
  for (const u of [author, peer]) cookies.set(u.id, await signIn(u.id));
});

afterAll(async () => {
  await app.close();
  await closeFactories();
});

function call(method: string, url: string, user: SeededUser, payload?: object) {
  return app.inject({
    method: method as "GET",
    url,
    headers: {
      cookie: cookies.get(user.id)!,
      "x-theta-client": "theta-test/1.0",
      ...(method === "POST" ? { "idempotency-key": randomUUID() } : {}),
      ...(payload ? { "content-type": "application/json" } : {}),
    },
    ...(payload ? { payload } : {}),
  });
}

async function storedBlocks(table: "posts" | "messages", id: number): Promise<unknown> {
  const [row] = await admin<{ body_blocks: unknown }[]>`
    SELECT body_blocks FROM ${admin(table)} WHERE id = ${id}`;
  return row?.body_blocks;
}

type Body = { id: number; bodyFormat: number; bodyBlocks: unknown };

describe("write paths store blocks, and the API serves them", () => {
  it("post create and edit, comment create — and every read shape", async () => {
    const created = await call("POST", `/api/v1/groups/${group.slug}/posts`, author, {
      bodyMarkdown: `Hej @[${peer.id}] og @[alle]`,
    });
    expect(created.statusCode, created.body).toBe(201);
    const post = created.json<{ data: Body }>().data;
    const expected = [
      {
        type: "paragraph",
        content: [
          { type: "text", text: "Hej " },
          { type: "mention", userId: peer.id, name: "Bo Berg" },
          { type: "text", text: " og " },
          // The author moderates the group, so the grant is recorded.
          { type: "mention", userId: null, name: "alle" },
        ],
      },
    ];
    expect(post.bodyFormat).toBe(1);
    expect(post.bodyBlocks).toEqual(expected);
    expect(await storedBlocks("posts", post.id)).toEqual(expected);

    const edited = await call("PATCH", `/api/v1/posts/${post.id}`, author, {
      bodyMarkdown: "**Rettet**",
    });
    expect(edited.statusCode, edited.body).toBe(200);
    const editedBlocks = [
      { type: "paragraph", content: [{ type: "strong", content: [{ type: "text", text: "Rettet" }] }] },
    ];
    expect(await storedBlocks("posts", post.id)).toEqual(editedBlocks);

    const comment = await call("POST", `/api/v1/posts/${post.id}/comments`, peer, {
      bodyMarkdown: "- et\n- to",
    });
    expect(comment.statusCode, comment.body).toBe(201);
    const commentBody = comment.json<{ data: Body }>().data;
    const list = [
      {
        type: "list",
        ordered: false,
        items: [
          [{ type: "paragraph", content: [{ type: "text", text: "et" }] }],
          [{ type: "paragraph", content: [{ type: "text", text: "to" }] }],
        ],
      },
    ];
    expect(commentBody.bodyBlocks).toEqual(list);
    expect(await storedBlocks("posts", commentBody.id)).toEqual(list);

    const detail = await call("GET", `/api/v1/posts/${post.id}`, peer);
    expect(detail.json<{ data: Body }>().data.bodyBlocks).toEqual(editedBlocks);

    const thread = await call("GET", `/api/v1/posts/${post.id}/comments`, peer);
    expect(thread.json<{ data: Body[] }>().data[0]?.bodyBlocks).toEqual(list);

    const listing = await call("GET", `/api/v1/groups/${group.slug}/posts`, peer);
    const card = listing
      .json<{ data: (Body & { comments: Body[] })[] }>()
      .data.find((p) => p.id === post.id);
    expect(card?.bodyBlocks).toEqual(editedBlocks);
    expect(card?.comments[0]?.bodyBlocks).toEqual(list);
  });

  it("an author's delete erases the blocks with the words (OSO-696)", async () => {
    const created = await call("POST", `/api/v1/groups/${group.slug}/posts`, author, {
      bodyMarkdown: "Fortrudt",
    });
    const id = created.json<{ data: Body }>().data.id;
    expect((await call("DELETE", `/api/v1/posts/${id}`, author)).statusCode).toBe(204);
    expect(await storedBlocks("posts", id)).toEqual([]);
  });

  it("DM create, reply and edit", async () => {
    const started = await call("POST", "/api/v1/conversations", author, {
      recipientUserIds: [peer.id],
      bodyMarkdown: "*Hej*",
    });
    expect(started.statusCode, started.body).toBe(201);
    const conversationId = started.json<{ data: { id: number } }>().data.id;

    const reply = await call("POST", `/api/v1/conversations/${conversationId}/messages`, author, {
      bodyMarkdown: "`kode`",
    });
    expect(reply.statusCode, reply.body).toBe(201);
    const message = reply.json<{ data: Body }>().data;
    expect(message.bodyFormat).toBe(1);
    expect(message.bodyBlocks).toEqual([{ type: "paragraph", content: [{ type: "code", text: "kode" }] }]);

    const edit = await call("PATCH", `/api/v1/messages/${message.id}`, author, {
      bodyMarkdown: "rettet",
    });
    expect(edit.statusCode, edit.body).toBe(200);
    // Sealed at rest (DM encryption) — read back the way the app reads it.
    expect((await openStoredMessage(message.id)).bodyBlocks).toEqual([
      { type: "paragraph", content: [{ type: "text", text: "rettet" }] },
    ]);

    const thread = await call("GET", `/api/v1/conversations/${conversationId}/messages`, peer);
    const first = thread.json<{ data: Body[] }>().data.find((m) => m.id !== message.id);
    expect(first?.bodyBlocks).toEqual([
      { type: "paragraph", content: [{ type: "em", content: [{ type: "text", text: "Hej" }] }] },
    ]);

    expect((await call("DELETE", `/api/v1/messages/${message.id}`, author)).statusCode).toBe(204);
    expect(await storedBlocks("messages", message.id)).toEqual([]);
  });
});

describe("tools/body-blocks backfill and audit", () => {
  const para = (text: string) => [{ type: "paragraph", content: [{ type: "text", text }] }];
  const post = (bodyRaw: string, bodyHtml: string) =>
    createPost({ groupId: group.id, authorId: author.id, bodyRaw, bodyHtml });
  const setBlocks = (id: number, blocks: unknown) =>
    admin`UPDATE posts SET body_blocks = ${admin.json(blocks as never)} WHERE id = ${id}`;
  const zero = { filled: 0, rewrote: 0, cleared: 0, legacy: 0, drift: 0 };

  it("fills, keeps, clears and repairs by what each row stores — never by when", async () => {
    // A row as the write path stored it before blocks existed: rendered with a
    // mention to a user who has since been RENAMED, so re-resolving today
    // would disagree with the HTML the reader is shown.
    const raw = `Tak @[${peer.id}] — se https://theta.dk`;
    const html = renderMarkdown(raw, { mentions: [{ id: peer.id, name: "Det gamle navn" }] });
    const old = await post(raw, html);
    // LEGACY: a Discourse-era row the ETL never rewrote — an `@handle` in the
    // source, a link Discourse cooked in the HTML. Nothing reproduces it.
    const legacy = await post(
      "Hej @terjak",
      '<p>Hej <a href="/profil/terjak" class="mention" data-user-id="199">@terjak</a></p>',
    );
    // DRIFT: blocks the write path wrote, whose HTML a CHANGED renderer no
    // longer reproduces (here: straight quotes the typographer now curls).
    // They still describe the stored HTML, so they stay.
    const drift = await post('"x"', '<p>"x"</p>');
    await setBlocks(drift, para('"x"'));

    const dry = await backfill(admin, { dryRun: true });
    expect(dry.posts).toMatchObject({ legacy: 1, drift: 1, cleared: 0 });
    expect(dry.posts.filled).toBeGreaterThanOrEqual(1);
    expect(await storedBlocks("posts", old)).toBeNull();

    const first = await backfill(admin, { batch: 1, missingOnly: true });
    // The drift row has blocks, so --missing-only never reads it.
    expect(first.posts).toEqual({ ...dry.posts, drift: 0 });
    expect(await storedBlocks("posts", old)).toEqual(
      renderBody(raw, { mentions: [{ id: peer.id, name: "Det gamle navn" }] }).bodyBlocks,
    );
    expect(await storedBlocks("posts", legacy)).toBeNull();
    const settled = { posts: { ...zero, legacy: 1, drift: 1 }, messages: zero };
    expect(await backfill(admin)).toEqual(settled);
    expect(await storedBlocks("posts", drift)).toEqual(para('"x"'));

    // STALE, the stage case: blocks an earlier backfill wrote for the legacy
    // row, from its source — they say `@terjak` as text where the HTML links.
    await setBlocks(legacy, para("Hej @terjak"));
    expect((await audit(admin)).stale.posts).toEqual([legacy]);
    const clearOne = { ...settled, posts: { ...settled.posts, cleared: 1, legacy: 0 } };
    expect(await backfill(admin)).toEqual(clearOne);
    expect(await storedBlocks("posts", legacy)).toBeNull();

    // STALE, the OSO-696 case: a previous-build pod edits the row into a pipe
    // table (its renderer still drew one) and keeps the pre-edit blocks. The
    // body no longer reproduces and the old words must not stay on the wire.
    await admin`
      UPDATE posts SET body_raw = '| a |\n|---|\n| 1 |',
                       body_html = '<table><tbody><tr><td>1</td></tr></tbody></table>'
       WHERE id = ${old}`;
    expect(await backfill(admin)).toEqual({ ...settled, posts: { ...settled.posts, cleared: 1 } });
    expect(await storedBlocks("posts", old)).toBeNull();

    // The same pod edit into words this renderer DOES reproduce: rewritten.
    await admin`UPDATE posts SET body_raw = 'Nye ord', body_html = '<p>Nye ord</p>' WHERE id = ${old}`;
    await setBlocks(old, para("gamle ord"));
    expect((await audit(admin)).lossy.posts).toEqual([old]);
    const rewrite = { ...settled, posts: { ...settled.posts, rewrote: 1 } };
    expect(await backfill(admin, { dryRun: true })).toEqual(rewrite);
    expect(await backfill(admin)).toEqual(rewrite);
    expect(await storedBlocks("posts", old)).toEqual(para("Nye ord"));
    expect(await backfill(admin)).toEqual(settled);

    const result = await audit(admin);
    expect(result.lossy).toEqual({ posts: [], messages: [] });
    expect(result.stale).toEqual({ posts: [], messages: [] });
    expect(result.legacy.posts).toEqual([legacy]);
    expect(result.drift.posts).toEqual([drift]);
  });
});
