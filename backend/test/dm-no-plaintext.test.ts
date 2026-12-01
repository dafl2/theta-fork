import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { notificationsRepo } from "../src/data/index.ts";
import { countDmPlaintext } from "../src/db/dm-jobs.ts";
import { setLlmClient } from "../src/modules/llm-bot/client.ts";
import { runBotReplyJob } from "../src/modules/llm-bot/job.ts";
import { runPushJob } from "../src/modules/notifications/jobs.ts";
import { RecordingQueue, setJobQueue } from "../src/modules/notifications/queue.ts";
import { buildServer } from "../src/server.ts";
import {
  admin,
  closeFactories,
  createGroup,
  createMembership,
  createUser,
  setGroupFeature,
  uniq,
  type SeededUser,
} from "./factories.ts";
import { signIn } from "./groups-factories.ts";

/**
 * THE PROMISE, CHECKED WHERE IT IS MADE (DM spec §5 "Tests"): "nobody can
 * read them by looking in the database".
 *
 * A known phrase goes in through EVERY path that stores DM text — a new
 * group conversation, a reply, a message to all, a rename (name + system
 * line), an edit, a report snapshot, the notification excerpts, a reaction
 * whose push quotes the message (OSO-950), a picture's description (OSO-1339),
 * the pushes themselves — titled by
 * the sealed name and quoting the sealed excerpts — a post's link shared into
 * a DM ("Send som besked", OSO-930), a bot's DM reply and its transcript, and
 * the idempotency copies of the POST answers.
 * Then EVERY table in the database is scanned, each row cast to text. The
 * phrase must be nowhere. A new table or column that copies DM text in
 * plaintext fails this without anybody having to remember to add it here.
 *
 * The job queue is a `RecordingQueue`, so pg-boss's own tables stay empty
 * here: its DM payloads (push, email, bot reply) carry ids only, and the
 * DM notification email is composed and sent by the job, never parked in
 * the mail outbox (`theta.mail`).
 */
const PHRASE = `Kodeord${Math.random().toString(36).slice(2, 10)}Blaabaer`;

let app: FastifyInstance;
const cookies = new Map<number, string>();
let keyCounter = 0;

function call(method: "GET" | "POST" | "PATCH" | "PUT", url: string, who: SeededUser, payload?: object) {
  return app.inject({
    method,
    url,
    headers: {
      cookie: cookies.get(who.id)!,
      "x-theta-client": "theta-test/1.0",
      ...(method === "POST" ? { "idempotency-key": `scan-${++keyCounter}-${uniq("k")}` } : {}),
    },
    ...(payload ? { payload } : {}),
  });
}

async function ok(res: Awaited<ReturnType<typeof call>>, status = 201) {
  expect(res.statusCode, res.body).toBe(status);
  return res.json<{ data: Record<string, any> }>().data;
}

let a: SeededUser;
let b: SeededUser;
let conversationId: number;
let botConversationId: number;
let sharedConversationId: number;
/** The Expo messages the push jobs below sent, by recipient. */
const pushed = new Map<number, Record<string, any>>();

/**
 * Run one notification's push job against a stubbed Expo, and keep what it
 * would have sent. The device token is the only thing the push writes down.
 */
async function pushFor(userId: number, notificationId: number): Promise<void> {
  await admin`
    INSERT INTO expo_push_subscriptions (user_id, expo_token)
    VALUES (${userId}, ${`ExponentPushToken[scan-${userId}]`}) ON CONFLICT DO NOTHING`;
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (_input: unknown, init?: { body?: unknown }) => {
    const [message] = JSON.parse(String(init?.body)) as Record<string, any>[];
    pushed.set(userId, message!);
    return new Response(JSON.stringify({ data: [{ status: "ok" }] }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  try {
    const result = await runPushJob({ notificationId, userId });
    expect(result.expoSent).toBe(1);
  } finally {
    globalThis.fetch = realFetch;
  }
}

async function dmNotificationAbout(userId: number, where: Record<string, string>): Promise<number> {
  const rows = await admin<{ id: string; data: Record<string, unknown> }[]>`
    SELECT id, data FROM notifications
     WHERE user_id = ${userId} AND notification_type = 1016 ORDER BY id`;
  const row = rows.find((r) => Object.entries(where).every(([k, v]) => String(r.data[k]) === v));
  expect(row, JSON.stringify(where)).toBeDefined();
  return Number(row!.id);
}

beforeAll(async () => {
  app = await buildServer();
  await app.ready();
  setJobQueue(new RecordingQueue());

  a = await createUser({ name: "Asta" });
  b = await createUser({ name: "Bent" });
  const c = await createUser({ name: "Cilla" });
  const owner = await createUser({ name: "Ole" });
  const group = await createGroup({ privacyLevel: "public_group", slug: uniq("scan") });
  for (const user of [a, b, c]) await createMembership(user.id, group.id);
  await createMembership(owner.id, group.id, { role: "admin" });
  for (const user of [a, b, c, owner]) cookies.set(user.id, await signIn(user.id));

  // A group conversation, a reply (which accepts), an accept, a message to all.
  const started = await ok(
    await call("POST", "/api/v1/conversations", a, {
      recipientUserIds: [b.id, c.id],
      bodyMarkdown: `${PHRASE} start`,
    }),
  );
  conversationId = started.id as number;
  const firstId = started.lastMessage.id as number;
  await ok(
    await call("POST", `/api/v1/conversations/${conversationId}/messages`, b, { bodyMarkdown: `${PHRASE} svar` }),
  );
  await ok(await call("POST", `/api/v1/conversations/${conversationId}/accept`, c), 200);
  // OSO-1339: Cilla sends a picture with a description, which is DM text too.
  const [picture] = await admin<{ id: string }[]>`
    INSERT INTO uploads (sha1, original_filename, url, extension, content_type, filesize, width, height,
                         user_id, scope_type, scope_id)
    VALUES (${uniq("sha")}, 'billede.jpg', ${`/uploads/${uniq("billede")}.jpg`}, 'jpg', 'image/jpeg', 1234, 800, 600,
            ${c.id}, 'conversation', ${conversationId})
    RETURNING id`;
  await ok(
    await call("POST", `/api/v1/conversations/${conversationId}/messages`, c, {
      bodyMarkdown: "",
      attachments: [{ uploadId: Number(picture!.id), altText: `${PHRASE} billede` }],
    }),
  );
  const toAll = await ok(
    await call("POST", `/api/v1/conversations/${conversationId}/messages`, a, { bodyMarkdown: `${PHRASE} til alle` }),
  );
  const toAllId = toAll.id as number;

  // OSO-950: Bent reacts to it, and the reaction's push quotes the message.
  await ok(
    await call("PUT", `/api/v1/messages/${toAllId}/reactions/${encodeURIComponent("👍")}`, b),
    200,
  );

  // A rename (the name and the "renamed" line) and an edit.
  await ok(await call("PATCH", `/api/v1/conversations/${conversationId}`, a, { name: PHRASE }), 200);
  await ok(await call("PATCH", `/api/v1/messages/${firstId}`, a, { bodyMarkdown: `${PHRASE} rettet` }), 200);

  // OSO-950: the pushes — Bent's for the message to all, under the
  // conversation's (sealed) name, and Asta's for the reaction, quoting her own
  // (sealed) words. Built in memory from what the job opens; nothing stored.
  await pushFor(b.id, await dmNotificationAbout(b.id, { message_id: String(toAllId) }));
  await pushFor(a.id, await dmNotificationAbout(a.id, { message_id: String(toAllId), reaction: "👍" }));

  // A report: Cilla reports Bent, whose message quotes the phrase.
  await ok(
    await call("POST", `/api/v1/conversations/${conversationId}/reports`, c, {
      userId: b.id,
      groupId: group.id,
      reason: "Spam",
    }),
  );

  // "Send som besked" (OSO-930): Asta shares a post's link with Ole, whom she
  // has no thread with, so it starts one — exactly as the web's
  // `useMessagePerson` does: ask for the thread, then start it.
  const messaging = await call("GET", `/api/v1/users/${owner.id}/messaging`, a);
  expect(messaging.statusCode, messaging.body).toBe(200);
  expect(messaging.json<{ data: { conversationId: number | null } }>().data.conversationId).toBeNull();
  const shared = await ok(
    await call("POST", "/api/v1/conversations", a, {
      recipientUserIds: [owner.id],
      bodyMarkdown: `https://app.theta.dk/grupper/${group.slug}/opslag/1#${PHRASE}`,
    }),
  );
  sharedConversationId = shared.id as number;

  // A DM with the group's bot: its reply and its transcript.
  await setGroupFeature(group.id, "group_bots");
  const bot = await ok(
    await call("POST", `/api/v1/groups/${group.slug}/bot`, owner, { name: "Hjælperen", persona: "Kort." }),
  );
  const botUserId = bot.user.id as number;
  const withBot = await ok(
    await call("POST", "/api/v1/conversations", a, {
      recipientUserIds: [botUserId],
      bodyMarkdown: `${PHRASE} til botten`,
    }),
  );
  botConversationId = withBot.id as number;
  setLlmClient({
    configured: true,
    async chatCompletion() {
      return { content: `${PHRASE} fra botten`, toolCalls: [] };
    },
  });
  try {
    await runBotReplyJob({
      kind: "dm",
      conversationId: botConversationId,
      botUserId,
      triggeringMessageId: withBot.lastMessage.id as number,
    });
  } finally {
    setLlmClient(null);
  }
});

afterAll(async () => {
  await app.close();
  await closeFactories();
});

describe("no DM text in the database", () => {
  it("wrote the phrase (the scan below is not vacuous)", async () => {
    const res = await call("GET", `/api/v1/conversations/${conversationId}/messages`, a);
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain(`${PHRASE} til alle`);
    expect(res.body).toContain(`${PHRASE} rettet`);
    expect(res.body).toContain(`${PHRASE} billede`);
    const sharedThread = await call("GET", `/api/v1/conversations/${sharedConversationId}/messages`, a);
    expect(sharedThread.body).toContain(PHRASE);

    // The pushes opened the name and the excerpts: the words left in memory only.
    const toBent = pushed.get(b.id)!;
    expect(toBent.title).toBe(PHRASE);
    expect(toBent.data.comm).toMatchObject({ title: PHRASE, text: `${PHRASE} til alle` });
    const toAsta = pushed.get(a.id)!;
    expect(toAsta.data.comm.kind).toBe("reaction");
    expect(toAsta.data.comm.text).toContain(`${PHRASE} til alle`);
    const [counts] = await admin<{
      traces: number;
      reports: number;
      excerpts: number;
      reactionQuotes: number;
      replays: number;
    }[]>`
      SELECT (SELECT count(*)::int FROM group_bot_traces t
                JOIN messages m ON m.id = t.message_id
               WHERE t.kind = 'dm' AND m.conversation_id = ${botConversationId}) AS traces,
             (SELECT count(*)::int FROM dm_reports WHERE conversation_id = ${conversationId}) AS reports,
             (SELECT count(*)::int FROM notifications
               WHERE notification_type = 1016 AND (data->>'conversation_id')::bigint = ${conversationId}
                 AND data->>'excerpt' LIKE 'dm1.%') AS excerpts,
             (SELECT count(*)::int FROM notifications
               WHERE notification_type = 1016 AND (data->>'conversation_id')::bigint = ${conversationId}
                 AND data ? 'reaction' AND data->>'excerpt' LIKE 'dm1.%') AS "reactionQuotes",
             (SELECT count(*)::int FROM idempotency_keys
               WHERE user_id = ${a.id} AND body ? 'enc') AS replays`;
    expect(counts!.traces).toBe(1);
    expect(counts!.reports).toBe(1);
    expect(counts!.excerpts).toBeGreaterThan(0);
    expect(counts!.reactionQuotes).toBe(1);
    // Asta's four POSTs that answer with DM text: three starts and a send.
    expect(counts!.replays).toBe(4);
  });

  it("leaves the phrase in no row of any table", async () => {
    const tables = await admin<{ schema: string; name: string }[]>`
      SELECT table_schema AS schema, table_name AS name FROM information_schema.tables
       WHERE table_type = 'BASE TABLE' AND table_schema NOT IN ('pg_catalog', 'information_schema')`;
    expect(tables.length).toBeGreaterThan(30);
    const hits: string[] = [];
    for (const table of tables) {
      const [row] = await admin.unsafe<{ n: number }[]>(
        `SELECT count(*)::int AS n FROM "${table.schema}"."${table.name}" x WHERE x::text LIKE $1`,
        [`%${PHRASE}%`],
      );
      if ((row?.n ?? 0) > 0) hits.push(`${table.schema}.${table.name}`);
    }
    expect(hits, "tables holding DM text in plaintext").toEqual([]);
  });

  /**
   * The backfill's closing check (src/db/dm-jobs.ts) looks for plaintext by
   * prefix alone, field by field. Every field written above is one it
   * counts, so after writes that all went in sealed it must count nothing —
   * if a path above wrote one of its fields some other way, this says so.
   */
  it("agrees with the backfill's own plaintext count", async () => {
    expect(await notificationsRepo.withSystemData(countDmPlaintext)).toEqual({
      messages: 0,
      altTexts: 0,
      names: 0,
      excerpts: 0,
      snapshots: 0,
      traces: 0,
      replays: 0,
    });
  });
});
