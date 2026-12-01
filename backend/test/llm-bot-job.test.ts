import type { FastifyInstance } from "fastify";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withData } from "../src/data/context.ts";
import { config, resetConfig } from "../src/config.ts";
import { NOTIFICATION_TYPES } from "../src/modules/notifications/types.ts";
import { enablePushForSuite } from "./vapid-helpers.ts";
import { buildServer } from "../src/server.ts";
import {
  admin,
  closeFactories,
  createGroup,
  createMembership,
  setGroupFeature,
  createUser,
  uniq,
  type SeededGroup,
  type SeededUser,
} from "./factories.ts";
import { signIn } from "./groups-factories.ts";
import { openStoredMessage } from "./dm-crypto-helpers.ts";
import { QUEUES, RecordingQueue, setJobQueue } from "../src/modules/notifications/queue.ts";
import { LlmError, setLlmClient, type LlmClient } from "../src/modules/llm-bot/client.ts";
import { runBotReplyJob } from "../src/modules/llm-bot/job.ts";

/**
 * ============================================================================
 * THE BOT REPLY JOB, END TO END
 * ============================================================================
 *
 * Two halves: does the right TRIGGER enqueue the job (through the real HTTP
 * routes, so `publishPost`/`publishMessage`'s actual wiring is what's under
 * test, not a stand-in for it), and does the JOB HANDLER itself do the right
 * thing once it runs (called directly with a stubbed LLM client — nothing in
 * this suite talks to a real model).
 */

let app: FastifyInstance;
let owner: SeededUser;
let member: SeededUser;
let stranger: SeededUser;
let group: SeededGroup;
let botUserId: number;
let queue: RecordingQueue;

const cookies: Record<string, string> = {};
const CLIENT = { "x-theta-client": "theta-test/1.0" };

function get(url: string, who?: string) {
  return app.inject({
    method: "GET",
    url,
    ...(who ? { headers: { cookie: cookies[who]! } } : {}),
  });
}

function write(
  method: "POST" | "PATCH",
  url: string,
  who: string | null,
  body?: unknown,
  extra: Record<string, string> = {},
) {
  return app.inject({
    method,
    url,
    headers: { ...CLIENT, ...(who ? { cookie: cookies[who]! } : {}), ...extra },
    ...(body === undefined ? {} : { payload: body as object }),
  });
}

let keyCounter = 0;
/** A fresh Idempotency-Key header — `POST /groups/{ref}/posts` and every `/conversations` write require one (D13). */
function idem(): Record<string, string> {
  keyCounter += 1;
  return { "idempotency-key": `bot-job-key-${keyCounter}-${Math.random().toString(36).slice(2)}` };
}

/** One message's rendered body, as a participant reads it. */
async function messageHtml(conversationId: number, messageId: number): Promise<string | null> {
  const res = await get(`/api/v1/conversations/${conversationId}/messages`, "member");
  expect(res.statusCode).toBe(200);
  const rows = res.json<{ data: { id: number; bodyHtml: string | null }[] }>().data;
  const row = rows.find((m) => m.id === messageId);
  expect(row).toBeDefined();
  return row!.bodyHtml;
}

let disablePush: () => void;

beforeAll(async () => {
  // The tag test below asserts a push IS enqueued for the person the bot
  // answers — see vapid-helpers.ts for why the teardown matters.
  disablePush = enablePushForSuite();

  app = await buildServer();
  await app.ready();

  owner = await createUser({ name: "Ejer" });
  member = await createUser({ name: "Medlem" });
  stranger = await createUser({ name: "Fremmed" });
  for (const [name, user] of Object.entries({ owner, member, stranger })) {
    cookies[name] = await signIn(user.id);
  }

  group = await createGroup({ privacyLevel: "public_group", slug: uniq("botjob") });
  await createMembership(owner.id, group.id, { role: "admin" });
  await createMembership(member.id, group.id);
  // Group bots are off until an operator enables them; creating one below
  // goes through the gated route.
  await setGroupFeature(group.id, "group_bots");

  const created = await write("POST", `/api/v1/groups/${group.slug}/bot`, "owner", {
    name: "Hjælperen",
    persona: "Du er venlig og kortfattet.",
  });
  botUserId = created.json<{ data: { user: { id: number } } }>().data.user.id;

  queue = new RecordingQueue();
  setJobQueue(queue);
});

afterAll(async () => {
  disablePush();
  await app.close();
  await closeFactories();
});

describe("the feed-mention trigger", () => {
  it("enqueues a bot-reply job when the bot is @mentioned in a new post", async () => {
    queue.clear();
    const res = await write(
      "POST",
      `/api/v1/groups/${group.slug}/posts`,
      "member",
      { bodyMarkdown: `Hej @[${botUserId}], kan du hjælpe?` },
      idem(),
    );
    expect(res.statusCode).toBe(201);
    const postId = res.json<{ data: { id: number } }>().data.id;

    const jobs = queue.for(QUEUES.botReply);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({
      kind: "feed",
      groupId: group.id,
      botUserId,
      mentioningPostId: postId,
    });

    /**
     * AND IT WAITS FOR THE COMMIT. `enqueue` reaches pg-boss on its own
     * connection, outside the transaction that wrote the post, so a worker
     * that claimed the job immediately would look for a post that is not
     * there yet and answer from the system prompt alone. Every notification
     * producer already passes this exact delay for the same reason
     * (`notifications/service.ts`); this one shipped without it.
     */
    expect(queue.jobs.find((j) => j.queue === QUEUES.botReply)?.options).toMatchObject({
      startAfterSeconds: 2,
    });
  });

  it("does not enqueue when nobody mentions the bot", async () => {
    queue.clear();
    const res = await write(
      "POST",
      `/api/v1/groups/${group.slug}/posts`,
      "member",
      { bodyMarkdown: "Bare et almindeligt opslag uden nogen nævnt." },
      idem(),
    );
    expect(res.statusCode).toBe(201);
    expect(queue.for(QUEUES.botReply)).toHaveLength(0);
  });

  it("enqueues on a comment that mentions the bot, not just a root post", async () => {
    const root = await write(
      "POST",
      `/api/v1/groups/${group.slug}/posts`,
      "member",
      { bodyMarkdown: "Et opslag at kommentere på." },
      idem(),
    );
    const rootId = root.json<{ data: { id: number } }>().data.id;

    queue.clear();
    // Comments need no Idempotency-Key — posts.ts's own header says so.
    const res = await write("POST", `/api/v1/posts/${rootId}/comments`, "member", {
      bodyMarkdown: `@[${botUserId}] hvad synes du?`,
    });
    expect(res.statusCode).toBe(201);
    const commentId = res.json<{ data: { id: number } }>().data.id;

    const jobs = queue.for(QUEUES.botReply);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ kind: "feed", mentioningPostId: commentId });
  });

  it("does not enqueue when the bot is disabled", async () => {
    const disabled = await write("POST", `/api/v1/groups/${group.slug}/bot/disable`, "owner");
    expect(disabled.statusCode).toBe(200);

    queue.clear();
    await write(
      "POST",
      `/api/v1/groups/${group.slug}/posts`,
      "member",
      { bodyMarkdown: `@[${botUserId}] er du der?` },
      idem(),
    );
    expect(queue.for(QUEUES.botReply)).toHaveLength(0);

    const enabled = await write("POST", `/api/v1/groups/${group.slug}/bot/enable`, "owner");
    expect(enabled.statusCode).toBe(200);
  });

  /**
   * `maybeEnqueueBotReply`'s `botUserId === input.actorId` guard, exercised
   * through the real route: the bot signs in like any other seeded user
   * (`signIn` mints a raw session — a real bot never could, having no
   * password, but the guard has to hold regardless of how the post got
   * authored) and mentions itself. A bot that could reply to its own post
   * would be one self-mention away from an infinite reply loop.
   */
  it("does not enqueue when the bot mentions itself", async () => {
    cookies.bot = await signIn(botUserId);

    queue.clear();
    const res = await write(
      "POST",
      `/api/v1/groups/${group.slug}/posts`,
      "bot",
      { bodyMarkdown: `Tak for spørgsmålet, @[${botUserId}] svarer straks!` },
      idem(),
    );
    expect(res.statusCode).toBe(201);
    expect(queue.for(QUEUES.botReply)).toHaveLength(0);
  });

  /**
   * `held` suppresses the bot exactly as it suppresses the human
   * notifications beside it (`publishPost`'s own comment) — a post nobody
   * else can see yet must not have the bot answer it before a moderator has.
   */
  it("does not enqueue for a post held pending moderator approval", async () => {
    const heldGroup = await createGroup({ privacyLevel: "public_group", slug: uniq("botheld") });
    await createMembership(owner.id, heldGroup.id, { role: "admin" });
    await createMembership(member.id, heldGroup.id);
    await admin`UPDATE groups SET moderation_mode = 'approval_mode' WHERE id = ${heldGroup.id}`;
    await setGroupFeature(heldGroup.id, "group_bots");

    const created = await write("POST", `/api/v1/groups/${heldGroup.slug}/bot`, "owner", {
      name: "Ventebot",
      persona: "",
    });
    const heldBotUserId = created.json<{ data: { user: { id: number } } }>().data.user.id;

    queue.clear();
    const res = await write(
      "POST",
      `/api/v1/groups/${heldGroup.slug}/posts`,
      "member",
      { bodyMarkdown: `@[${heldBotUserId}] er der nogen hjemme?` },
      idem(),
    );
    // Held, not rejected — same "published but hidden" shape as any other
    // approval-mode post.
    expect(res.statusCode).toBe(201);
    expect(queue.for(QUEUES.botReply)).toHaveLength(0);
  });
});

describe("the DM trigger", () => {
  it("enqueues on the first message of a new 1:1 conversation with the bot", async () => {
    queue.clear();
    const res = await write(
      "POST",
      "/api/v1/conversations",
      "member",
      { recipientUserIds: [botUserId], bodyMarkdown: "Hej bot, kan du hjælpe mig?" },
      idem(),
    );
    expect(res.statusCode).toBe(201);

    const jobs = queue.for(QUEUES.botReply);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ kind: "dm", botUserId });
    // The DM half of the same commit race — see the feed trigger above.
    expect(queue.jobs.find((j) => j.queue === QUEUES.botReply)?.options).toMatchObject({
      startAfterSeconds: 2,
    });
  });

  it("enqueues again on a reply in the same conversation — every message, not just the first", async () => {
    const start = await write(
      "POST",
      "/api/v1/conversations",
      "member",
      { recipientUserIds: [botUserId], bodyMarkdown: "Første besked." },
      idem(),
    );
    expect(start.statusCode).toBe(201);
    const conversationId = start.json<{ data: { id: number } }>().data.id;

    queue.clear();
    const res = await write(
      "POST",
      `/api/v1/conversations/${conversationId}/messages`,
      "member",
      { bodyMarkdown: "Og endnu en besked." },
      idem(),
    );
    expect(res.statusCode).toBe(201);
    expect(queue.for(QUEUES.botReply)).toHaveLength(1);
  });

  it("does not enqueue a DM between two humans", async () => {
    queue.clear();
    await write(
      "POST",
      "/api/v1/conversations",
      "member",
      { recipientUserIds: [owner.id], bodyMarkdown: "Hej, intet med botten at gøre." },
      idem(),
    );
    expect(queue.for(QUEUES.botReply)).toHaveLength(0);
  });

  it("does not enqueue on a plain message when the bot is one of three participants, not a strict 1:1", async () => {
    queue.clear();
    await write(
      "POST",
      "/api/v1/conversations",
      "member",
      {
        recipientUserIds: [botUserId, owner.id],
        bodyMarkdown: "Gruppe-DM med botten som tredjepart.",
      },
      idem(),
    );
    expect(queue.for(QUEUES.botReply)).toHaveLength(0);
  });

  /**
   * IN A GROUP DM THE BOT ANSWERS WHEN ADDRESSED BY NAME — a message that
   * opens "Kære <navn>", the rule in `modules/llm-bot/address.ts`. These go
   * through the real route so it is `publishMessage`'s wiring under test,
   * not the matcher (llm-bot-address.test.ts pins that on its own).
   */
  it("enqueues in a group DM when the message opens with Kære and the bot's name", async () => {
    queue.clear();
    const res = await write(
      "POST",
      "/api/v1/conversations",
      "member",
      {
        recipientUserIds: [botUserId, owner.id],
        bodyMarkdown: "Kære Hjælperen, hvornår er der møde?",
      },
      idem(),
    );
    expect(res.statusCode).toBe(201);
    const jobs = queue.for(QUEUES.botReply);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ kind: "dm", botUserId });

    // And the greeting is styled in the sent message, so everyone in the
    // room can see the keyword was hit — rendered once, at write time.
    const { id, lastMessage } = res.json<{
      data: { id: number; lastMessage: { id: number } };
    }>().data;
    expect(await messageHtml(id, lastMessage.id)).toBe(
      '<p><span class="theta-bot-address">Kære Hjælperen</span>, hvornår er der møde?</p>',
    );
  });

  it("styles nothing in a plain group-DM message, or in a 1:1 where every message is answered", async () => {
    const plain = await write(
      "POST",
      "/api/v1/conversations",
      "member",
      { recipientUserIds: [botUserId, owner.id], bodyMarkdown: "Hej alle sammen." },
      idem(),
    );
    const p = plain.json<{ data: { id: number; lastMessage: { id: number } } }>().data;
    expect(await messageHtml(p.id, p.lastMessage.id)).toBe("<p>Hej alle sammen.</p>");

    const oneToOne = await write(
      "POST",
      "/api/v1/conversations",
      "member",
      { recipientUserIds: [botUserId], bodyMarkdown: "Kære Hjælperen, hej." },
      idem(),
    );
    const o = oneToOne.json<{ data: { id: number; lastMessage: { id: number } } }>().data;
    expect(await messageHtml(o.id, o.lastMessage.id)).toBe("<p>Kære Hjælperen, hej.</p>");
  });

  it("enqueues on a later message in the group DM, case-insensitively", async () => {
    const start = await write(
      "POST",
      "/api/v1/conversations",
      "member",
      { recipientUserIds: [botUserId, owner.id], bodyMarkdown: "Hej alle sammen." },
      idem(),
    );
    const conversationId = start.json<{ data: { id: number } }>().data.id;

    queue.clear();
    const res = await write(
      "POST",
      `/api/v1/conversations/${conversationId}/messages`,
      "owner",
      { bodyMarkdown: "kære hjælperen: hvad var det nu, vi besluttede?" },
      idem(),
    );
    expect(res.statusCode).toBe(201);
    expect(queue.for(QUEUES.botReply)).toHaveLength(1);
    expect(queue.for(QUEUES.botReply)[0]).toMatchObject({ kind: "dm", botUserId, conversationId });
  });

  it("does not enqueue in a group DM when the name is only a prefix, or Kære is not first", async () => {
    queue.clear();
    await write(
      "POST",
      "/api/v1/conversations",
      "member",
      { recipientUserIds: [botUserId, owner.id], bodyMarkdown: "Kære Hjælperens venner" },
      idem(),
    );
    await write(
      "POST",
      "/api/v1/conversations",
      "member",
      { recipientUserIds: [botUserId, owner.id], bodyMarkdown: "Hej. Kære Hjælperen, er du der?" },
      idem(),
    );
    expect(queue.for(QUEUES.botReply)).toHaveLength(0);
  });
});

describe("runBotReplyJob", () => {
  afterAll(() => setLlmClient(null));

  function stub(client: LlmClient): void {
    setLlmClient(client);
  }

  it("posts the model's reply as a threaded comment under the mentioning post", async () => {
    const root = await write(
      "POST",
      `/api/v1/groups/${group.slug}/posts`,
      "member",
      { bodyMarkdown: `@[${botUserId}] hvornår er der loppemarked?` },
      idem(),
    );
    const postId = root.json<{ data: { id: number } }>().data.id;

    stub({
      configured: true,
      async chatCompletion() {
        return { content: "Der er loppemarked på lørdag.", toolCalls: [] };
      },
    });

    // The person who just asked is active BY CONSTRUCTION — pinned so the
    // push assertion below holds whatever the timing (OSO-597, OSO-842).
    await admin`UPDATE users SET last_seen_at = now() WHERE id = ${member.id}`;
    queue.clear();
    try {
      await runBotReplyJob({ kind: "feed", groupId: group.id, botUserId, mentioningPostId: postId });
    } finally {
      await admin`UPDATE users SET last_seen_at = NULL WHERE id = ${member.id}`;
    }

    const rows = await admin<{ id: string | number; body_raw: string; author_id: string | number }[]>`
      SELECT id, body_raw, author_id FROM posts WHERE parent_id = ${postId}`;
    expect(rows).toHaveLength(1);
    expect(Number(rows[0]?.author_id)).toBe(botUserId);
    // OSO-678: the reply OPENS by @-tagging the person it answers — the
    // canonical token, prepended by the job, not begged of the model. On its
    // own line, so a reply that opens with block-level markdown (a fence, a
    // heading, a list) is not broken by a same-line prefix.
    expect(rows[0]?.body_raw).toBe(`@[${member.id}]\n\nDer er loppemarked på lørdag.`);

    // The tag is a REAL mention, resolved through `composePost` like any
    // other — the `post_mentions` row proves it will render as a link
    // rather than staying literal text.
    const mentions = await admin<{ user_id: string | number }[]>`
      SELECT user_id FROM post_mentions WHERE post_id = ${Number(rows[0]?.id)}`;
    expect(mentions.map((m) => Number(m.user_id))).toEqual([member.id]);

    // Being replied to notified the person BEFORE this feature too. The tag
    // rides OSO-596's reply+mention collapse exactly like a human composer's
    // Svar-prefill: ONE row, and for a member with default preferences it is
    // the reply-typed one — never a second mention row for the same event.
    const notifications = await admin<{ notification_type: number }[]>`
      SELECT notification_type FROM notifications
       WHERE user_id = ${member.id} AND post_id = ${Number(rows[0]?.id)}`;
    expect(notifications.map((n) => Number(n.notification_type))).toEqual([
      NOTIFICATION_TYPES.reply,
    ]);

    // …and the push arrives although they are active: the server no longer
    // skips it (OSO-842); the phone hides it only while Theta is on screen.
    expect(queue.for(QUEUES.push)).toHaveLength(1);

    // The debug trace, written alongside the reply — and NAMING it. The job
    // posts the reply first precisely so it can: a trace with a null
    // `post_id` is one `GET /posts/{id}/bot/trace` can never find.
    const traces = await admin<{ succeeded: boolean; kind: string; post_id: string | number | null; message_id: string | number | null; transcript: unknown }[]>`
      SELECT succeeded, kind, post_id, message_id, transcript FROM group_bot_traces
       WHERE group_id = ${group.id} ORDER BY created_at DESC, id DESC LIMIT 1`;
    expect(traces[0]).toMatchObject({ succeeded: true, kind: "feed" });
    expect(Number(traces[0]?.post_id)).toBe(Number(rows[0]?.id));
    expect(traces[0]?.message_id).toBeNull();

    // The stored transcript's final assistant turn is byte-identical to the
    // posted body, tag included — nothing in the UI diffs them, so a drift
    // here would surface first in a moderation dispute.
    const turns = traces[0]?.transcript as { role: string; content: string }[];
    expect(turns[turns.length - 1]).toMatchObject({
      role: "assistant",
      content: rows[0]?.body_raw,
    });
  });

  /**
   * ═══════════════════════════════════════════════════════════════════════
   * THE LEADING TAG — OSO-678's edges
   * ═══════════════════════════════════════════════════════════════════════
   * Prepending is deterministic, so the ways it can go wrong are doubling (a
   * persona that already tells the model to open with the tag), tagging
   * somebody the token cannot honestly name (anonymous — the token renders
   * their real name; deleted — the token stays literal `@[id]` text), and
   * tagging a bot.
   */
  it("strips any tag the model opened with itself — right id, wrong id, markup-wrapped", async () => {
    // The model sees its own previously-tagged turns as history and imitates
    // the opener — sometimes with the WRONG id, which unguarded would
    // mention-notify an unrelated user.
    const cases = [
      { emitted: `@[${member.id}] Ja, alle er velkomne.`, kept: "Ja, alle er velkomne." },
      { emitted: `**@[${owner.id}]** Tak for spørgsmålet!`, kept: "Tak for spørgsmålet!" },
      { emitted: `@[${owner.id}|Ejer] Velkommen!`, kept: "Velkommen!" },
    ];
    for (const { emitted, kept } of cases) {
      const root = await write(
        "POST",
        `/api/v1/groups/${group.slug}/posts`,
        "member",
        { bodyMarkdown: `@[${botUserId}] er der plads til flere?` },
        idem(),
      );
      const postId = root.json<{ data: { id: number } }>().data.id;

      stub({
        configured: true,
        async chatCompletion() {
          return { content: emitted, toolCalls: [] };
        },
      });

      await runBotReplyJob({
        kind: "feed",
        groupId: group.id,
        botUserId,
        mentioningPostId: postId,
      });

      const rows = await admin<{ body_raw: string }[]>`
        SELECT body_raw FROM posts WHERE parent_id = ${postId}`;
      expect(rows[0]?.body_raw).toBe(`@[${member.id}]\n\n${kept}`);
    }
  });

  it("does not tag an anonymous author — the token would carry their real name", async () => {
    const tagGroup = await createGroup({ privacyLevel: "public_group", slug: uniq("bottag") });
    await createMembership(owner.id, tagGroup.id, { role: "admin" });
    await createMembership(member.id, tagGroup.id);
    await admin`UPDATE groups SET allow_anonymous_posts = true WHERE id = ${tagGroup.id}`;
    await setGroupFeature(tagGroup.id, "group_bots");
    const created = await write("POST", `/api/v1/groups/${tagGroup.slug}/bot`, "owner", {
      name: "Tagbot",
      persona: "",
    });
    const tagBotUserId = created.json<{ data: { user: { id: number } } }>().data.user.id;

    const root = await write(
      "POST",
      `/api/v1/groups/${tagGroup.slug}/posts`,
      "member",
      { bodyMarkdown: `@[${tagBotUserId}] kan du svare uden at afsløre mig?`, isAnonymous: true },
      idem(),
    );
    const postId = root.json<{ data: { id: number } }>().data.id;

    stub({
      configured: true,
      async chatCompletion() {
        return { content: "Selvfølgelig.", toolCalls: [] };
      },
    });

    await runBotReplyJob({
      kind: "feed",
      groupId: tagGroup.id,
      botUserId: tagBotUserId,
      mentioningPostId: postId,
    });

    const rows = await admin<{ body_raw: string }[]>`
      SELECT body_raw FROM posts WHERE parent_id = ${postId}`;
    expect(rows).toHaveLength(1);
    expect(rows[0]?.body_raw).toBe("Selvfølgelig.");
  });

  it("does not tag an author whose account is soft-deleted — the token would stay literal text", async () => {
    // `lookupUserIds` (the resolver `composePost` uses) filters
    // `deleted_at IS NULL`, so a mention of a deleted account never becomes
    // a link: the bot would post a bare "@[4711] …". Skip the tag instead.
    const leaver = await createUser({ name: "Paa Vej Ud" });
    await createMembership(leaver.id, group.id);
    cookies.leaver = await signIn(leaver.id);

    const root = await write(
      "POST",
      `/api/v1/groups/${group.slug}/posts`,
      "leaver",
      { bodyMarkdown: `@[${botUserId}] et sidste spørgsmål` },
      idem(),
    );
    const postId = root.json<{ data: { id: number } }>().data.id;
    await admin`UPDATE users SET deleted_at = now() WHERE id = ${leaver.id}`;

    stub({
      configured: true,
      async chatCompletion() {
        return { content: "Svar til en, der er rejst.", toolCalls: [] };
      },
    });
    await runBotReplyJob({ kind: "feed", groupId: group.id, botUserId, mentioningPostId: postId });

    const rows = await admin<{ body_raw: string }[]>`
      SELECT body_raw FROM posts WHERE parent_id = ${postId}`;
    expect(rows).toHaveLength(1);
    expect(rows[0]?.body_raw).toBe("Svar til en, der er rejst.");
  });

  it("does not tag when the mentioning post's author is the bot itself", async () => {
    // Cannot happen through the trigger (`maybeEnqueueBotReply` refuses a
    // self-mention), but the job can be handed any post id — a stale or
    // hand-crafted payload must not make the bot @-tag itself.
    const root = await write(
      "POST",
      `/api/v1/groups/${group.slug}/posts`,
      "member",
      { bodyMarkdown: `@[${botUserId}] første spørgsmål` },
      idem(),
    );
    const postId = root.json<{ data: { id: number } }>().data.id;
    stub({
      configured: true,
      async chatCompletion() {
        return { content: "Første svar.", toolCalls: [] };
      },
    });
    await runBotReplyJob({ kind: "feed", groupId: group.id, botUserId, mentioningPostId: postId });
    const botComment = await admin<{ id: string | number }[]>`
      SELECT id FROM posts WHERE parent_id = ${postId}`;
    const botCommentId = Number(botComment[0]!.id);

    stub({
      configured: true,
      async chatCompletion() {
        return { content: "Svar på mit eget svar.", toolCalls: [] };
      },
    });
    await runBotReplyJob({
      kind: "feed",
      groupId: group.id,
      botUserId,
      mentioningPostId: botCommentId,
    });

    const rows = await admin<{ body_raw: string }[]>`
      SELECT body_raw FROM posts WHERE parent_id = ${botCommentId}`;
    expect(rows).toHaveLength(1);
    expect(rows[0]?.body_raw).toBe("Svar på mit eget svar.");
  });

  it("appends the model's reply to the DM conversation", async () => {
    const start = await write(
      "POST",
      "/api/v1/conversations",
      "member",
      { recipientUserIds: [botUserId], bodyMarkdown: "Hvad kan du hjælpe med?" },
      idem(),
    );
    const { id: conversationId, lastMessage } = start.json<{
      data: { id: number; lastMessage: { id: number } | null };
    }>().data;
    const triggeringMessageId = lastMessage!.id;

    stub({
      configured: true,
      async chatCompletion() {
        return { content: "Jeg kan svare på spørgsmål om gruppen.", toolCalls: [] };
      },
    });

    await runBotReplyJob({
      kind: "dm",
      conversationId,
      botUserId,
      triggeringMessageId,
    });

    const rows = await admin<{ id: string | number; author_id: number }[]>`
      SELECT id, author_id FROM messages
       WHERE conversation_id = ${conversationId} AND author_id = ${botUserId}`;
    expect(rows).toHaveLength(1);
    // Sealed at rest (DM encryption) — read back the way the app reads it.
    expect((await openStoredMessage(Number(rows[0]!.id))).bodyRaw).toBe(
      "Jeg kan svare på spørgsmål om gruppen.",
    );

    // The DM side of the same linkage — `message_id` set, `post_id` null.
    const traces = await admin<{ kind: string; post_id: string | number | null; message_id: string | number | null }[]>`
      SELECT kind, post_id, message_id FROM group_bot_traces
       WHERE bot_user_id = ${botUserId} AND kind = 'dm' ORDER BY created_at DESC, id DESC LIMIT 1`;
    expect(traces[0]?.kind).toBe("dm");
    expect(Number(traces[0]?.message_id)).toBe(Number(rows[0]?.id));
    expect(traces[0]?.post_id).toBeNull();
  });

  it("tells the model whether it is in a 1:1 or a group conversation", async () => {
    const seen: string[] = [];
    stub({
      configured: true,
      async chatCompletion({ messages }) {
        seen.push(messages[0]?.content ?? "");
        return { content: "Javel.", toolCalls: [] };
      },
    });

    const oneToOne = await write(
      "POST",
      "/api/v1/conversations",
      "member",
      { recipientUserIds: [botUserId], bodyMarkdown: "Hej." },
      idem(),
    );
    const one = oneToOne.json<{ data: { id: number; lastMessage: { id: number } } }>().data;
    await runBotReplyJob({
      kind: "dm",
      conversationId: one.id,
      botUserId,
      triggeringMessageId: one.lastMessage.id,
    });

    const groupDm = await write(
      "POST",
      "/api/v1/conversations",
      "member",
      { recipientUserIds: [botUserId, owner.id], bodyMarkdown: "Kære Hjælperen, hej." },
      idem(),
    );
    const many = groupDm.json<{ data: { id: number; lastMessage: { id: number } } }>().data;
    await runBotReplyJob({
      kind: "dm",
      conversationId: many.id,
      botUserId,
      triggeringMessageId: many.lastMessage.id,
    });

    expect(seen).toHaveLength(2);
    // The 1:1 wording says one person and nobody else reads along …
    expect(seen[0]).toContain("én person");
    expect(seen[0]).not.toContain("gruppesamtale");
    // … which would be a lie in a room of three.
    expect(seen[1]).toContain("gruppesamtale");
    expect(seen[1]).not.toContain("én person");
  });

  it("falls back to a visible error reply when the LLM call fails, rather than throwing", async () => {
    const root = await write(
      "POST",
      `/api/v1/groups/${group.slug}/posts`,
      "member",
      { bodyMarkdown: `@[${botUserId}] test af fejlhåndtering` },
      idem(),
    );
    const postId = root.json<{ data: { id: number } }>().data.id;

    stub({
      configured: true,
      async chatCompletion() {
        throw new LlmError("boom");
      },
    });

    await expect(
      runBotReplyJob({ kind: "feed", groupId: group.id, botUserId, mentioningPostId: postId }),
    ).resolves.toBeUndefined();

    const rows = await admin<{ body_raw: string }[]>`
      SELECT body_raw FROM posts WHERE parent_id = ${postId}`;
    expect(rows).toHaveLength(1);
    // The fallback is NEVER tagged (OSO-678): a provider outage must not
    // name-tag everyone who pinged the bot onto an apology.
    expect(rows[0]?.body_raw).toBe(
      "Beklager, der gik noget galt, da jeg forsøgte at svare. Prøv gerne igen.",
    );

    const traces = await admin<{ succeeded: boolean }[]>`
      SELECT succeeded FROM group_bot_traces
       WHERE group_id = ${group.id} ORDER BY created_at DESC, id DESC LIMIT 1`;
    expect(traces[0]?.succeeded).toBe(false);
  });

  /**
   * `job.ts`'s own note: "a tool-calling model that emits nothing but tool
   * calls, forever, is still a failure of the SAME kind as a network error" —
   * a blank final answer throws `ToolLoopExhausted` and is caught exactly
   * like an `LlmError`, rather than posting an empty reply nobody can read.
   */
  it("falls back to a visible error reply when the model's final answer is empty", async () => {
    const root = await write(
      "POST",
      `/api/v1/groups/${group.slug}/posts`,
      "member",
      { bodyMarkdown: `@[${botUserId}] test af tomt svar` },
      idem(),
    );
    const postId = root.json<{ data: { id: number } }>().data.id;

    stub({
      configured: true,
      async chatCompletion() {
        return { content: "   ", toolCalls: [] };
      },
    });

    await runBotReplyJob({ kind: "feed", groupId: group.id, botUserId, mentioningPostId: postId });

    const rows = await admin<{ body_raw: string }[]>`
      SELECT body_raw FROM posts WHERE parent_id = ${postId}`;
    expect(rows).toHaveLength(1);
    expect(rows[0]?.body_raw).toContain("Beklager");

    const traces = await admin<{ succeeded: boolean }[]>`
      SELECT succeeded FROM group_bot_traces
       WHERE group_id = ${group.id} ORDER BY created_at DESC, id DESC LIMIT 1`;
    expect(traces[0]?.succeeded).toBe(false);
  });

  it("does nothing for a disabled bot", async () => {
    await write("POST", `/api/v1/groups/${group.slug}/bot/disable`, "owner");

    const root = await write(
      "POST",
      `/api/v1/groups/${group.slug}/posts`,
      "owner",
      { bodyMarkdown: "Et opslag uden nogen aktiv bot." },
      idem(),
    );
    const postId = root.json<{ data: { id: number } }>().data.id;

    stub({
      configured: true,
      async chatCompletion() {
        throw new Error("should never be called");
      },
    });

    await runBotReplyJob({ kind: "feed", groupId: group.id, botUserId, mentioningPostId: postId });

    const rows = await admin<{ id: number }[]>`SELECT id FROM posts WHERE parent_id = ${postId}`;
    expect(rows).toHaveLength(0);

    await write("POST", `/api/v1/groups/${group.slug}/bot/enable`, "owner");
  });

  /**
   * ═══════════════════════════════════════════════════════════════════════
   * THE KILL SWITCH HAS TO REACH THE BOT
   * ═══════════════════════════════════════════════════════════════════════
   * `modules/bots/gate.ts` guarded only the six configuration routes, so an
   * operator who wound the experiment down for a group that already had a
   * running bot switched off nothing at all: the bot kept answering, and the
   * group's own admins could no longer disable it, because those same six
   * routes had started answering 404. The bot is enabled here throughout —
   * the flag alone is what has to stop it.
   */
  it("does nothing once the operator turns the experiment off, even for a bot that is still enabled", async () => {
    const root = await write(
      "POST",
      `/api/v1/groups/${group.slug}/posts`,
      "member",
      { bodyMarkdown: `@[${botUserId}] er eksperimentet slukket?` },
      idem(),
    );
    const postId = root.json<{ data: { id: number } }>().data.id;

    stub({
      configured: true,
      async chatCompletion() {
        throw new Error("should never be called — the feature flag must return first");
      },
    });

    await setGroupFeature(group.id, "group_bots", false);
    await runBotReplyJob({ kind: "feed", groupId: group.id, botUserId, mentioningPostId: postId });
    expect(
      await admin<{ id: number }[]>`SELECT id FROM posts WHERE parent_id = ${postId}`,
    ).toHaveLength(0);

    // And back on, so the reply lands — the flag is the only thing that
    // changed between the two runs.
    await setGroupFeature(group.id, "group_bots", true);
    stub({
      configured: true,
      async chatCompletion() {
        return { content: "Nu er det tændt igen.", toolCalls: [] };
      },
    });
    await runBotReplyJob({ kind: "feed", groupId: group.id, botUserId, mentioningPostId: postId });
    expect(
      await admin<{ id: number }[]>`SELECT id FROM posts WHERE parent_id = ${postId}`,
    ).toHaveLength(1);
  });

  /**
   * ═══════════════════════════════════════════════════════════════════════
   * AN ANONYMOUS AUTHOR IS NOT NAMED TO THE MODEL, AND SO NOT IN THE TRACE
   * ═══════════════════════════════════════════════════════════════════════
   * The transcript is stored verbatim and served to every member who can see
   * the group's content, so a name that reaches the prompt is a name the
   * whole group can read off the reply — permanently. `replyChainForBot`
   * used to select `users.name` flat.
   */
  it("never puts an anonymous author's name in the prompt or the trace", async () => {
    const anonGroup = await createGroup({ privacyLevel: "public_group", slug: uniq("botanon") });
    await createMembership(owner.id, anonGroup.id, { role: "admin" });
    await createMembership(member.id, anonGroup.id);
    await admin`UPDATE groups SET allow_anonymous_posts = true WHERE id = ${anonGroup.id}`;
    await setGroupFeature(anonGroup.id, "group_bots");
    const created = await write("POST", `/api/v1/groups/${anonGroup.slug}/bot`, "owner", {
      name: "Anonymbot",
      persona: "",
    });
    const anonBotUserId = created.json<{ data: { user: { id: number } } }>().data.user.id;

    const root = await write(
      "POST",
      `/api/v1/groups/${anonGroup.slug}/posts`,
      "member",
      { bodyMarkdown: "Noget jeg helst ikke vil skrive under på.", isAnonymous: true },
      idem(),
    );
    expect(root.statusCode).toBe(201);
    const rootId = root.json<{ data: { id: number } }>().data.id;

    // Somebody else pulls the bot into the anonymous author's thread.
    const comment = await write("POST", `/api/v1/posts/${rootId}/comments`, "owner", {
      bodyMarkdown: `@[${anonBotUserId}] hvad synes du?`,
    });
    const commentId = comment.json<{ data: { id: number } }>().data.id;

    let sawPrompt = "";
    stub({
      configured: true,
      async chatCompletion({ messages }) {
        sawPrompt = JSON.stringify(messages);
        return { content: "Jeg har ingen holdning.", toolCalls: [] };
      },
    });
    await runBotReplyJob({
      kind: "feed",
      groupId: anonGroup.id,
      botUserId: anonBotUserId,
      mentioningPostId: commentId,
    });

    // `member` is "Medlem". The anonymous turn is in the history — the bot
    // needs to see WHAT was said — under the same word the product uses
    // everywhere else for an author it will not name.
    expect(sawPrompt).toContain("Noget jeg helst ikke vil skrive under på.");
    expect(sawPrompt).toContain("Anonym:");
    expect(sawPrompt).not.toContain("Medlem");

    const traces = await admin<{ transcript: unknown }[]>`
      SELECT transcript FROM group_bot_traces
       WHERE group_id = ${anonGroup.id} ORDER BY created_at DESC, id DESC LIMIT 1`;
    expect(JSON.stringify(traces[0]?.transcript)).not.toContain("Medlem");
  });

  /**
   * `posts_all` (drizzle/0011) is group-visibility and nothing else, so a
   * chain walk that does not say `deleted_at IS NULL` reads content the
   * thread no longer shows — and writes it into a transcript every member can
   * read, which is the one place it becomes permanent.
   */
  it("leaves a deleted ancestor out of the reply context entirely", async () => {
    const root = await write(
      "POST",
      `/api/v1/groups/${group.slug}/posts`,
      "member",
      { bodyMarkdown: "Fortrolig oplysning jeg straks fortryder." },
      idem(),
    );
    const rootId = root.json<{ data: { id: number } }>().data.id;
    const comment = await write("POST", `/api/v1/posts/${rootId}/comments`, "owner", {
      bodyMarkdown: `@[${botUserId}] kan du svare her?`,
    });
    const commentId = comment.json<{ data: { id: number } }>().data.id;

    const deleted = await app.inject({
      method: "DELETE",
      url: `/api/v1/posts/${rootId}`,
      headers: { ...CLIENT, cookie: cookies.member! },
    });
    expect(deleted.statusCode).toBe(204);

    let sawPrompt = "";
    stub({
      configured: true,
      async chatCompletion({ messages }) {
        sawPrompt = JSON.stringify(messages);
        return { content: "Ja, det kan jeg.", toolCalls: [] };
      },
    });
    await runBotReplyJob({
      kind: "feed",
      groupId: group.id,
      botUserId,
      mentioningPostId: commentId,
    });

    expect(sawPrompt).not.toContain("Fortrolig oplysning");
    // The mention itself is still there — only the withdrawn ancestor is gone.
    expect(sawPrompt).toContain("kan du svare her?");
  });

  /**
   * ═══════════════════════════════════════════════════════════════════════
   * THE BOT REMEMBERS THE THREAD IT IS IN, NOT JUST ITS OWN BRANCH — OSO-595
   * ═══════════════════════════════════════════════════════════════════════
   * A thread is a tree and the reply chain is one branch of it, so a NEW
   * top-level comment under the same post used to arrive with nothing above
   * it but the root post: the bot could not see the answer it had given in
   * the sibling branch a minute earlier, and introduced itself from scratch
   * every time. The second question below is the reported case.
   */
  it("sees its own earlier answer in a SIBLING branch of the same thread", async () => {
    const root = await write(
      "POST",
      `/api/v1/groups/${group.slug}/posts`,
      "member",
      { bodyMarkdown: "Velkommen til gruppen, still spørgsmål her." },
      idem(),
    );
    const rootId = root.json<{ data: { id: number } }>().data.id;

    const first = await write("POST", `/api/v1/posts/${rootId}/comments`, "member", {
      bodyMarkdown: `@[${botUserId}] hvem er du?`,
    });
    const firstId = first.json<{ data: { id: number } }>().data.id;
    stub({
      configured: true,
      async chatCompletion() {
        return { content: "Jeg er Havebotten, og jeg svarer på spørgsmål om haven.", toolCalls: [] };
      },
    });
    await runBotReplyJob({ kind: "feed", groupId: group.id, botUserId, mentioningPostId: firstId });

    // A SIBLING branch: a second top-level comment, not a reply to the first.
    const second = await write("POST", `/api/v1/posts/${rootId}/comments`, "member", {
      bodyMarkdown: `@[${botUserId}] hvornår må jeg beskære?`,
    });
    const secondId = second.json<{ data: { id: number } }>().data.id;

    let sawPrompt: { role: string; content: string }[] = [];
    stub({
      configured: true,
      async chatCompletion({ messages }) {
        sawPrompt = messages as { role: string; content: string }[];
        return { content: "I marts.", toolCalls: [] };
      },
    });
    await runBotReplyJob({ kind: "feed", groupId: group.id, botUserId, mentioningPostId: secondId });

    // Its own turn is there, AS ITS OWN — `assistant`, not a stranger's line.
    expect(
      sawPrompt.find((m) => m.content.includes("Jeg er Havebotten"))?.role,
    ).toBe("assistant");
    // …and so is the question it answered, or the answer stands alone.
    const text = JSON.stringify(sawPrompt);
    expect(text).toContain("hvem er du?");
    // The chain itself is untouched: the root post and the new question.
    expect(text).toContain("Velkommen til gruppen");
    expect(text).toContain("hvornår må jeg beskære?");

    // IN THE ORDER IT HAPPENED. Both reads come back oldest-first, but the
    // sibling branch interleaves with the chain in time, and a transcript
    // that jumps backwards reads as a different conversation.
    const at = (needle: string) => sawPrompt.findIndex((m) => m.content.includes(needle));
    expect(at("Velkommen til gruppen")).toBeLessThan(at("hvem er du?"));
    expect(at("hvem er du?")).toBeLessThan(at("Jeg er Havebotten"));
    expect(at("Jeg er Havebotten")).toBeLessThan(at("hvornår må jeg beskære?"));
  });

  /** Its own thread and no further: another post's conversation is not context. */
  it("does not drag another thread's answers in with it", async () => {
    const elsewhere = await write(
      "POST",
      `/api/v1/groups/${group.slug}/posts`,
      "member",
      { bodyMarkdown: `@[${botUserId}] et helt andet emne` },
      idem(),
    );
    const elsewhereId = elsewhere.json<{ data: { id: number } }>().data.id;
    stub({
      configured: true,
      async chatCompletion() {
        return { content: "Svaret i den anden traad.", toolCalls: [] };
      },
    });
    await runBotReplyJob({
      kind: "feed",
      groupId: group.id,
      botUserId,
      mentioningPostId: elsewhereId,
    });

    const own = await write(
      "POST",
      `/api/v1/groups/${group.slug}/posts`,
      "member",
      { bodyMarkdown: `@[${botUserId}] mit eget emne` },
      idem(),
    );
    const ownId = own.json<{ data: { id: number } }>().data.id;

    let sawPrompt = "";
    stub({
      configured: true,
      async chatCompletion({ messages }) {
        sawPrompt = JSON.stringify(messages);
        return { content: "Svaret her.", toolCalls: [] };
      },
    });
    await runBotReplyJob({ kind: "feed", groupId: group.id, botUserId, mentioningPostId: ownId });

    expect(sawPrompt).toContain("mit eget emne");
    expect(sawPrompt).not.toContain("Svaret i den anden traad.");
    expect(sawPrompt).not.toContain("et helt andet emne");
  });

  it("skips silently, without posting anything, once the platform-wide rate limit is spent", async () => {
    // 1, not 0 — the schema requires a positive integer. The bot has already
    // authored several posts/messages earlier in this file, so a budget of 1
    // is already spent by the time this test runs.
    process.env.THETA_BOT_REPLY_RATE_LIMIT_PER_HOUR = "1";
    resetConfig();
    expect(config().botReplyRateLimitPerHour).toBe(1);

    const root = await write(
      "POST",
      `/api/v1/groups/${group.slug}/posts`,
      "member",
      { bodyMarkdown: `@[${botUserId}] test af rate limit` },
      idem(),
    );
    const postId = root.json<{ data: { id: number } }>().data.id;

    stub({
      configured: true,
      async chatCompletion() {
        throw new Error("should never be called — the budget check must return first");
      },
    });

    await runBotReplyJob({ kind: "feed", groupId: group.id, botUserId, mentioningPostId: postId });

    const rows = await admin<{ id: number }[]>`SELECT id FROM posts WHERE parent_id = ${postId}`;
    expect(rows).toHaveLength(0);

    delete process.env.THETA_BOT_REPLY_RATE_LIMIT_PER_HOUR;
    resetConfig();
  });
});

describe("GET /groups/{ref}/bot/traces", () => {
  it("is readable by any group member, not just an admin — deliberately, see the route's own description", async () => {
    const root = await write(
      "POST",
      `/api/v1/groups/${group.slug}/posts`,
      "member",
      { bodyMarkdown: `@[${botUserId}] endnu et spørgsmål` },
      idem(),
    );
    const postId = root.json<{ data: { id: number } }>().data.id;

    setLlmClient({
      configured: true,
      async chatCompletion() {
        return { content: "Et svar til sporingstesten.", toolCalls: [] };
      },
    });
    await runBotReplyJob({ kind: "feed", groupId: group.id, botUserId, mentioningPostId: postId });
    setLlmClient(null);

    const res = await get(`/api/v1/groups/${group.slug}/bot/traces`, "member");
    expect(res.statusCode).toBe(200);
    const traces = res.json<{
      data: { id: number; kind: string; succeeded: boolean; transcript: unknown }[];
    }>().data;
    expect(traces.length).toBeGreaterThan(0);
    expect(traces[0]?.succeeded).toBe(true);
    // The raw transcript, unshaped — the final assistant turn is in it.
    expect(JSON.stringify(traces[0]?.transcript)).toContain("Et svar til sporingstesten.");

    /**
     * BUT NOT SIGNED OUT, public group or not (OSO-695). A transcript holds
     * tool results, and `group_members` answers with the roster — a list of
     * people, which nobody outside Theta gets out of it.
     */
    const anon = await get(`/api/v1/groups/${group.slug}/bot/traces`);
    expect(anon.statusCode).toBe(401);
    expect(anon.json<{ error: { code: string } }>().error.code).toBe("unauthenticated");
  });

  /**
   * A DM WITH THE BOT IS NOT THE GROUP'S BUSINESS. A `kind = 'dm'` trace is
   * stored under the bot's `group_id`, and its transcript is the DM history
   * the bot was prompted with. The group's debug list used to return it to
   * every member who can see the group; it may reach only the conversation's
   * own participants, through `GET /messages/{id}/bot/trace`.
   */
  it("never lists a DM conversation's trace, and RLS hides it from anyone outside the conversation", async () => {
    const SECRET = "hemmelig-dm-sætning-7f3a";
    const start = await write(
      "POST",
      "/api/v1/conversations",
      "member",
      { recipientUserIds: [botUserId], bodyMarkdown: `Kære bot, ${SECRET}` },
      idem(),
    );
    const { id: conversationId, lastMessage } = start.json<{
      data: { id: number; lastMessage: { id: number } | null };
    }>().data;

    setLlmClient({
      configured: true,
      async chatCompletion() {
        return { content: "Et privat svar.", toolCalls: [] };
      },
    });
    await runBotReplyJob({
      kind: "dm",
      conversationId,
      botUserId,
      triggeringMessageId: lastMessage!.id,
    });
    setLlmClient(null);

    // Layer 1 — the route: `owner` is a group admin, not in the conversation.
    const res = await get(`/api/v1/groups/${group.slug}/bot/traces`, "owner");
    expect(res.statusCode).toBe(200);
    const traces = res.json<{ data: { kind: string }[] }>().data;
    expect(traces.some((t) => t.kind === "dm")).toBe(false);
    expect(res.body).not.toContain(SECRET);

    // Layer 2 — RLS, read directly as each viewer. THIS conversation's trace,
    // found as the table owner (no RLS), then looked up by id as each viewer.
    const [trace] = await admin<{ id: string | number }[]>`
      SELECT t.id FROM group_bot_traces t JOIN messages m ON m.id = t.message_id
       WHERE t.kind = 'dm' AND m.conversation_id = ${conversationId}`;
    expect(trace).toBeDefined();
    const canSee = (viewerId: number) =>
      withData({ id: viewerId, isStaff: false }, (ctx) =>
        ctx.tx.execute(sql`SELECT id FROM group_bot_traces WHERE id = ${Number(trace!.id)}`),
      ).then((rows) => (rows as unknown as unknown[]).length === 1);

    const platformAdmin = await createUser({ name: "Platformsadmin", admin: true });
    expect(await canSee(owner.id)).toBe(false); // group admin, not in the conversation
    expect(await canSee(platformAdmin.id)).toBe(false); // staff, not in the conversation
    expect(await canSee(member.id)).toBe(true); // the participant
  });

  /**
   * ═══════════════════════════════════════════════════════════════════════
   * THE MEMBER GETS THE WHOLE TRANSCRIPT, PERSONA INCLUDED — OSO-677
   * ═══════════════════════════════════════════════════════════════════════
   * A product decision reversing the original admin-only gate: the system
   * prompt at the head of every transcript — the group's `persona` quoted
   * verbatim — is served to every viewer the route is open to at all. The
   * ?-icon's promise ("see how the bot got here") is only honest if the
   * prompt it worked from is in what it opens, and the bot itself is now
   * told it may share its instructions when asked.
   */
  it("shows the persona to an admin and to a plain member alike", async () => {
    const root = await write(
      "POST",
      `/api/v1/groups/${group.slug}/posts`,
      "member",
      { bodyMarkdown: `@[${botUserId}] et spørgsmål om personaen` },
      idem(),
    );
    const postId = root.json<{ data: { id: number } }>().data.id;

    setLlmClient({
      configured: true,
      async chatCompletion() {
        return { content: "Et svar med persona i sporet.", toolCalls: [] };
      },
    });
    await runBotReplyJob({ kind: "feed", groupId: group.id, botUserId, mentioningPostId: postId });
    setLlmClient(null);

    type Traces = { data: { transcript: unknown }[] };
    const asOwner = await get(`/api/v1/groups/${group.slug}/bot/traces`, "owner");
    expect(JSON.stringify(asOwner.json<Traces>().data[0]?.transcript)).toContain(
      "Du er venlig og kortfattet.",
    );

    const asMember = await get(`/api/v1/groups/${group.slug}/bot/traces`, "member");
    const memberTranscript = JSON.stringify(asMember.json<Traces>().data[0]?.transcript);
    expect(memberTranscript).toContain("Du er venlig og kortfattet.");
    expect(memberTranscript).toContain("Et svar med persona i sporet.");
  });
});

describe("GET /posts/{id}/bot/trace", () => {
  /** Mention the bot, run the job, hand back the id of the comment it wrote. */
  async function botReply(prompt: string, answer: string): Promise<number> {
    const root = await write(
      "POST",
      `/api/v1/groups/${group.slug}/posts`,
      "member",
      { bodyMarkdown: `@[${botUserId}] ${prompt}` },
      idem(),
    );
    const postId = root.json<{ data: { id: number } }>().data.id;
    setLlmClient({
      configured: true,
      async chatCompletion() {
        return { content: answer, toolCalls: [] };
      },
    });
    await runBotReplyJob({ kind: "feed", groupId: group.id, botUserId, mentioningPostId: postId });
    setLlmClient(null);
    const rows = await admin<{ id: number }[]>`SELECT id FROM posts WHERE parent_id = ${postId}`;
    return Number(rows[0]!.id);
  }

  it("serves the transcript behind one bot reply to any member who can read it", async () => {
    const replyId = await botReply("hvad koster det?", "Det er gratis.");

    const res = await get(`/api/v1/posts/${replyId}/bot/trace`, "member");
    expect(res.statusCode).toBe(200);
    const trace = res.json<{
      data: { kind: string; succeeded: boolean; transcript: unknown };
    }>().data;
    expect(trace.kind).toBe("feed");
    expect(trace.succeeded).toBe(true);
    expect(JSON.stringify(trace.transcript)).toContain("Det er gratis.");
    // The persona included — public since OSO-677, same as the group listing.
    expect(JSON.stringify(trace.transcript)).toContain("Du er venlig og kortfattet.");
  });

  it("404s for a post no bot wrote — the ordinary answer, not an error", async () => {
    const own = await write(
      "POST",
      `/api/v1/groups/${group.slug}/posts`,
      "member",
      { bodyMarkdown: "Et helt almindeligt opslag." },
      idem(),
    );
    const postId = own.json<{ data: { id: number } }>().data.id;

    const res = await get(`/api/v1/posts/${postId}/bot/trace`, "member");
    expect(res.statusCode).toBe(404);
  });

  it("inherits the POST's own visibility rule and not one of its own — a public group's reply is readable by a non-member", async () => {
    const replyId = await botReply("er I åbne i weekenden?", "Ja, lørdag og søndag.");

    // `group` is a PUBLIC group, so a non-member reads its posts — and
    // therefore reads how the bot got to one. This is the decision the route
    // description spells out, asserted at its widest point rather than
    // described: whoever may read the answer may read the transcript.
    const res = await get(`/api/v1/posts/${replyId}/bot/trace`, "stranger");
    expect(res.statusCode).toBe(200);

    // Signed in, that is. The reply itself is readable anonymously; how the
    // bot got there can name members, so it is not (OSO-695).
    expect((await get(`/api/v1/posts/${replyId}/bot/trace`)).statusCode).toBe(401);
  });
});

describe("GET /messages/{id}/bot/trace", () => {
  it("serves the transcript behind a bot's DM reply to a participant", async () => {
    const start = await write(
      "POST",
      "/api/v1/conversations",
      "member",
      { recipientUserIds: [botUserId], bodyMarkdown: "Hvad er jeres åbningstider?" },
      idem(),
    );
    const { id: conversationId, lastMessage } = start.json<{
      data: { id: number; lastMessage: { id: number } | null };
    }>().data;

    setLlmClient({
      configured: true,
      async chatCompletion() {
        return { content: "Vi har åbent 10-16.", toolCalls: [] };
      },
    });
    await runBotReplyJob({
      kind: "dm",
      conversationId,
      botUserId,
      triggeringMessageId: lastMessage!.id,
    });
    setLlmClient(null);

    const rows = await admin<{ id: number }[]>`
      SELECT id FROM messages
       WHERE conversation_id = ${conversationId} AND author_id = ${botUserId}
       ORDER BY created_at DESC, id DESC LIMIT 1`;
    const replyId = Number(rows[0]!.id);

    const res = await get(`/api/v1/messages/${replyId}/bot/trace`, "member");
    expect(res.statusCode).toBe(200);
    const trace = res.json<{ data: { kind: string; transcript: unknown } }>().data;
    expect(trace.kind).toBe("dm");
    expect(JSON.stringify(trace.transcript)).toContain("Vi har åbent 10-16.");

    // A NON-PARTICIPANT gets the same 404 an absent message gets — message ids
    // are one platform-wide sequence, so anything else is an oracle over every
    // private conversation. Same rule as the reaction routes.
    const outsider = await get(`/api/v1/messages/${replyId}/bot/trace`, "stranger");
    expect(outsider.statusCode).toBe(404);
  });
});
