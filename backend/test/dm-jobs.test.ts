import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { isSealed } from "../src/crypto/dm/cipher.ts";
import { localProvider, setKeyProviderForTest } from "../src/crypto/dm/kek.ts";
import { notificationsRepo } from "../src/data/index.ts";
import { runDmBackfill, runDmPlaceholder, runDmRewrap } from "../src/db/dm-jobs.ts";
import { excerpt, excerptCutAnywhere, NOTIFICATION_EXCERPT_LENGTH } from "../src/modules/content/excerpt.ts";
import { openStoredResponse } from "../src/modules/dms/sealed.ts";
import {
  dropDmChecks,
  openStoredExcerpt,
  openStoredMessage,
  openStoredName,
  openStoredSnapshotTexts,
  storedConversationKey,
} from "./dm-crypto-helpers.ts";
import { admin, closeFactories, createGroup, createUser, uniq } from "./factories.ts";

const quiet = () => {};

/** A conversation as Release A found it: every DM text field in plaintext. */
async function seedLegacyConversation() {
  const author = await createUser({ name: "Ane" });
  const peer = await createUser({ name: "Per" });
  const group = await createGroup({ privacyLevel: "public_group", slug: uniq("legacy") });
  const [conv] = await admin<{ id: string }[]>`
    INSERT INTO conversations (created_by_id, name, message_count)
    VALUES (${author.id}, 'Gamle venner', 3) RETURNING id`;
  const conversationId = Number(conv!.id);
  await admin`
    INSERT INTO conversation_participants (conversation_id, user_id, state)
    VALUES (${conversationId}, ${author.id}, 'accepted'), (${conversationId}, ${peer.id}, 'accepted')`;
  const blocks = [{ type: "paragraph", content: [{ type: "text", text: "Gammel hemmelighed" }] }];
  const [first] = await admin<{ id: string }[]>`
    INSERT INTO messages (conversation_id, seq, author_id, kind, body_raw, body_html, body_blocks, published_at)
    VALUES (${conversationId}, 1, ${author.id}, 'regular', 'Gammel hemmelighed',
            '<p>Gammel hemmelighed</p>', ${admin.json(blocks as never)}, now())
    RETURNING id`;
  const [line] = await admin<{ id: string }[]>`
    INSERT INTO messages (conversation_id, seq, author_id, kind, action_code, action_text, published_at)
    VALUES (${conversationId}, 2, ${author.id}, 'system', 'renamed_conversation', 'Gamle venner', now())
    RETURNING id`;
  // A deleted message, as the scrub leaves it: nothing to seal.
  await admin`
    INSERT INTO messages (conversation_id, seq, author_id, kind, body_raw, body_html, body_blocks, published_at, deleted_at)
    VALUES (${conversationId}, 3, ${author.id}, 'regular', '', '', '[]'::jsonb, now(), now())`;
  const firstId = Number(first!.id);
  // A notification from before `message_id` was written.
  const [note] = await admin<{ id: string }[]>`
    INSERT INTO notifications (user_id, notification_type, actor_id, data)
    VALUES (${peer.id}, 1016, ${author.id},
            ${admin.json({ conversation_id: conversationId, excerpt: "Gammel hemmelighed", display_name: "Ane" })})
    RETURNING id`;
  await admin`
    INSERT INTO dm_reports (conversation_id, reported_user_id, reported_by_id, group_id, messages_snapshot)
    VALUES (${conversationId}, ${author.id}, ${peer.id}, ${group.id},
            ${admin.json([{ created_at: "2026-09-01T10:00:00Z", text: "Gammel hemmelighed" }])})`;
  await admin`
    INSERT INTO group_bot_traces (group_id, bot_user_id, kind, succeeded, transcript, message_id)
    VALUES (${group.id}, ${author.id}, 'dm', true, ${admin.json([{ role: "user", content: "Gammel hemmelighed" }])}, ${firstId}),
           (${group.id}, ${author.id}, 'dm', false, ${admin.json([{ role: "user", content: "Uden svar" }])}, NULL)`;
  // The stored answers of a start and a send, from before they were sealed —
  // and a post's answer, which is not DM text and must stay as it is.
  const startKey = uniq("start");
  const sendKey = uniq("send");
  const postKey = uniq("post");
  const startAnswer = { id: conversationId, name: "Gamle venner", participants: [], lastMessage: { excerpt: "Gammel hemmelighed" } };
  const sendAnswer = { id: firstId, conversationId, bodyFormat: "markdown", bodyHtml: "<p>Gammel hemmelighed</p>" };
  const postAnswer = { id: 4242, bodyFormat: "markdown", bodyHtml: "<p>Et opslag</p>" };
  await admin`
    INSERT INTO idempotency_keys (user_id, key, request_hash, status, body) VALUES
      (${author.id}, ${startKey}, 'h', 201, ${admin.json(startAnswer)}),
      (${author.id}, ${sendKey}, 'h', 201, ${admin.json(sendAnswer)}),
      (${author.id}, ${postKey}, 'h', 201, ${admin.json(postAnswer)})`;
  return {
    conversationId,
    firstId,
    renameLineId: Number(line!.id),
    notificationId: Number(note!.id),
    authorId: author.id,
    replays: { [startKey]: startAnswer, [sendKey]: sendAnswer, [postKey]: postAnswer },
  };
}

async function storedReplay(userId: number, key: string) {
  const [row] = await admin<{ body: unknown }[]>`
    SELECT body FROM idempotency_keys WHERE user_id = ${userId} AND key = ${key}`;
  return row!.body;
}

async function everything() {
  const [row] = await admin<{ all: unknown }[]>`
    SELECT jsonb_build_object(
      'c', (SELECT jsonb_agg(to_jsonb(c) ORDER BY c.id) FROM conversations c),
      'm', (SELECT jsonb_agg(to_jsonb(m) ORDER BY m.id) FROM messages m),
      'n', (SELECT jsonb_agg(to_jsonb(n) ORDER BY n.id) FROM notifications n),
      'r', (SELECT jsonb_agg(to_jsonb(r) ORDER BY r.id) FROM dm_reports r),
      't', (SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM group_bot_traces t),
      'i', (SELECT jsonb_agg(to_jsonb(i) ORDER BY i.user_id, i.key) FROM idempotency_keys i)) AS all`;
  return row!.all;
}

// The backfill's input is plaintext DM text, which Release B's CHECKs refuse
// (drizzle/0096): it is what a database still on Release A holds.
let restoreDmChecks: () => Promise<void>;
beforeAll(async () => {
  restoreDmChecks = await dropDmChecks();
});
afterEach(() => setKeyProviderForTest(null));
afterAll(async () => {
  await restoreDmChecks();
  await closeFactories();
});

describe("runDmBackfill", () => {
  it("seals every plaintext DM field, stamps old notifications, and ends with zero plaintext", async () => {
    const seeded = await seedLegacyConversation();
    const report = await runDmBackfill(quiet);

    expect(report.sealed).toEqual({
      names: 1,
      messageFields: 4,
      excerpts: 1,
      stamped: 1,
      snapshots: 1,
      traces: 1,
      replays: 2,
    });
    expect(report.orphanTracesDeleted).toBe(1);
    expect(report.orphanExcerptsCleared).toBe(0);
    expect(report.orphanReplaysDeleted).toBe(0);
    expect(report.plaintextLeft).toEqual({ messages: 0, altTexts: 0, names: 0, excerpts: 0, snapshots: 0, traces: 0, replays: 0 });

    expect(await openStoredName(seeded.conversationId)).toBe("Gamle venner");
    expect(await openStoredMessage(seeded.firstId)).toMatchObject({
      bodyRaw: "Gammel hemmelighed",
      bodyHtml: "<p>Gammel hemmelighed</p>",
      bodyBlocks: [{ type: "paragraph", content: [{ type: "text", text: "Gammel hemmelighed" }] }],
    });
    expect((await openStoredMessage(seeded.renameLineId)).actionText).toBe("Gamle venner");
    const [note] = await admin<{ data: Record<string, unknown> }[]>`
      SELECT data FROM notifications WHERE id = ${seeded.notificationId}`;
    expect(note!.data.message_id).toBe(seeded.firstId);
    expect(await openStoredExcerpt(seeded.notificationId)).toBe("Gammel hemmelighed");
    expect(await openStoredSnapshotTexts(seeded.conversationId)).toEqual(["Gammel hemmelighed"]);

    // The DM answers are sealed and replay as they were; the post's is untouched.
    for (const [key, answer] of Object.entries(seeded.replays)) {
      const stored = await storedReplay(seeded.authorId, key);
      if ("bodyFormat" in answer && !("conversationId" in answer)) {
        expect(stored).toEqual(answer);
        continue;
      }
      expect(stored).toMatchObject({ enc: expect.stringMatching(/^dm1\./), c: seeded.conversationId });
      const replayed = await notificationsRepo.withSystemData((ctx) =>
        openStoredResponse(ctx, stored, { userId: seeded.authorId, key }),
      );
      expect(replayed).toEqual(answer);
    }
  });

  it("still stamps a notification whose excerpt was cut inside a mention, as before OSO-1140", async () => {
    const author = await createUser({ name: "Ane" });
    const peer = await createUser({ name: "Per" });
    const [conv] = await admin<{ id: string }[]>`
      INSERT INTO conversations (created_by_id, message_count) VALUES (${author.id}, 1) RETURNING id`;
    const conversationId = Number(conv!.id);
    await admin`
      INSERT INTO conversation_participants (conversation_id, user_id, state)
      VALUES (${conversationId}, ${author.id}, 'accepted'), (${conversationId}, ${peer.id}, 'accepted')`;
    const body = `${"x".repeat(95)} @[${peer.id}] ses i morgen`;
    const [message] = await admin<{ id: string }[]>`
      INSERT INTO messages (conversation_id, seq, author_id, kind, body_raw, body_html, body_blocks, published_at)
      VALUES (${conversationId}, 1, ${author.id}, 'regular', ${body}, ${`<p>${body}</p>`}, '[]'::jsonb, now())
      RETURNING id`;
    const oldCut = excerptCutAnywhere(body, NOTIFICATION_EXCERPT_LENGTH);
    expect(oldCut).not.toBe(excerpt(body, NOTIFICATION_EXCERPT_LENGTH));
    const [note] = await admin<{ id: string }[]>`
      INSERT INTO notifications (user_id, notification_type, actor_id, data)
      VALUES (${peer.id}, 1016, ${author.id}, ${admin.json({ conversation_id: conversationId, excerpt: oldCut })})
      RETURNING id`;

    await runDmBackfill(quiet);

    const [row] = await admin<{ data: Record<string, unknown> }[]>`
      SELECT data FROM notifications WHERE id = ${Number(note!.id)}`;
    expect(row!.data.message_id).toBe(Number(message!.id));
    expect(await openStoredExcerpt(Number(note!.id))).toBe(oldCut);
  });

  it("seals plaintext that merely starts with dm1. — a name 'dm1.x', a body 'dm1.foo'", async () => {
    const author = await createUser({ name: "Ane" });
    const [conv] = await admin<{ id: string }[]>`
      INSERT INTO conversations (created_by_id, name, message_count)
      VALUES (${author.id}, 'dm1.x', 1) RETURNING id`;
    const conversationId = Number(conv!.id);
    await admin`
      INSERT INTO conversation_participants (conversation_id, user_id, state)
      VALUES (${conversationId}, ${author.id}, 'accepted')`;
    const [message] = await admin<{ id: string }[]>`
      INSERT INTO messages (conversation_id, seq, author_id, kind, body_raw, body_html, published_at)
      VALUES (${conversationId}, 1, ${author.id}, 'regular', 'dm1.foo', '<p>dm1.foo</p>', now())
      RETURNING id`;

    const report = await runDmBackfill(quiet);
    expect(report.sealed).toMatchObject({ names: 1, messageFields: 2 });
    const [stored] = await admin<{ name: string; body_raw: string; body_html: string }[]>`
      SELECT c.name, m.body_raw, m.body_html FROM conversations c JOIN messages m ON m.conversation_id = c.id
       WHERE c.id = ${conversationId}`;
    for (const value of [stored!.name, stored!.body_raw, stored!.body_html]) expect(isSealed(value), value).toBe(true);
    expect(await openStoredName(conversationId)).toBe("dm1.x");
    expect(await openStoredMessage(Number(message!.id))).toMatchObject({
      bodyRaw: "dm1.foo",
      bodyHtml: "<p>dm1.foo</p>",
    });
  });

  it("clears DM text whose conversation is gone, so the count can reach zero", async () => {
    // Stage, 2026-10-13: eight excerpts from 2026-08-07 named conversations
    // that no longer exist. Nothing can seal them (no key) and nobody can read
    // them (no participants), and they kept `plaintextLeft` above zero.
    const user = await createUser({ name: "Ane" });
    const gone = 999_999_999_999;
    const [note] = await admin<{ id: string }[]>`
      INSERT INTO notifications (user_id, notification_type, actor_id, data)
      VALUES (${user.id}, 1016, ${user.id},
              ${admin.json({ conversation_id: gone, excerpt: "Forældreløs hemmelighed", display_name: "Ane" })})
      RETURNING id`;
    const replayKey = uniq("orphan");
    await admin`
      INSERT INTO idempotency_keys (user_id, key, request_hash, status, body)
      VALUES (${user.id}, ${replayKey}, 'h', 201,
              ${admin.json({ id: 1, conversationId: gone, bodyFormat: "markdown", bodyHtml: "<p>Forældreløs hemmelighed</p>" })})`;

    const report = await runDmBackfill(quiet);
    expect(report.orphanExcerptsCleared).toBe(1);
    expect(report.orphanReplaysDeleted).toBe(1);
    expect(report.plaintextLeft).toEqual({ messages: 0, altTexts: 0, names: 0, excerpts: 0, snapshots: 0, traces: 0, replays: 0 });

    const [kept] = await admin<{ data: Record<string, unknown> }[]>`SELECT data FROM notifications WHERE id = ${note!.id}`;
    expect(kept!.data).not.toHaveProperty("excerpt");
    expect(kept!.data.conversation_id).toBe(gone);
    expect(await admin`SELECT 1 FROM idempotency_keys WHERE key = ${replayKey}`).toHaveLength(0);
  });

  it("changes nothing on a second run", async () => {
    await seedLegacyConversation();
    await runDmBackfill(quiet);
    const before = await everything();
    const again = await runDmBackfill(quiet);
    expect(again.sealed).toEqual({
      names: 0,
      messageFields: 0,
      excerpts: 0,
      stamped: 0,
      snapshots: 0,
      traces: 0,
      replays: 0,
    });
    expect(again.orphanTracesDeleted).toBe(0);
    expect(again.orphanExcerptsCleared).toBe(0);
    expect(again.orphanReplaysDeleted).toBe(0);
    expect(await everything()).toEqual(before);
  });
});

describe("runDmPlaceholder", () => {
  it("refuses anything but the local provider", async () => {
    setKeyProviderForTest({ ...localProvider(Buffer.alloc(32, 1)), name: "openbao" });
    await expect(runDmPlaceholder(quiet)).rejects.toThrow(/development boxes only/);
  });

  it("replaces every DM text with the placeholder, under fresh keys", async () => {
    const seeded = await seedLegacyConversation();
    await admin`INSERT INTO idempotency_keys (user_id, key, request_hash) VALUES
      ((SELECT created_by_id FROM conversations WHERE id = ${seeded.conversationId}), ${uniq("k")}, 'h')`;
    // A picture's description sealed under stage's key (OSO-1339): it cannot
    // open here, and there is no stand-in that would describe the picture.
    const [picture] = await admin<{ id: string }[]>`
      INSERT INTO uploads (sha1, original_filename, url, extension, filesize)
      VALUES (${uniq("sha")}, 'billede.jpg', ${`/uploads/${uniq("b")}.jpg`}, 'jpg', 1) RETURNING id`;
    await admin`
      INSERT INTO message_attachments (message_id, upload_id, position, kind, alt_text)
      VALUES (${seeded.firstId}, ${Number(picture!.id)}, 0, 'image', 'dm1.fra-stage')`;
    // ...and its frozen copy on the report's snapshot line.
    await admin`
      UPDATE dm_reports
         SET messages_snapshot = jsonb_set(messages_snapshot, '{0,pictures}', '["dm1.fra-stage"]'::jsonb)
       WHERE conversation_id = ${seeded.conversationId}`;
    const report = await runDmPlaceholder(quiet);
    expect(report.plaintextLeft).toEqual({ messages: 0, altTexts: 0, names: 0, excerpts: 0, snapshots: 0, traces: 0, replays: 0 });
    expect(await openStoredName(seeded.conversationId)).toBe("[krypteret besked]");
    expect((await openStoredMessage(seeded.firstId)).bodyRaw).toBe("[krypteret besked]");
    expect((await openStoredMessage(seeded.renameLineId)).actionText).toBe("[krypteret besked]");
    expect(await openStoredExcerpt(seeded.notificationId)).toBe("[krypteret besked]");
    expect(await openStoredSnapshotTexts(seeded.conversationId)).toEqual(["[krypteret besked]"]);
    expect(await admin`SELECT 1 FROM idempotency_keys`).toHaveLength(0);
    expect(
      await admin`SELECT alt_text FROM message_attachments WHERE message_id = ${seeded.firstId}`,
    ).toEqual([{ alt_text: null }]);
    const [snapshot] = await admin<{ messages_snapshot: Record<string, unknown>[] }[]>`
      SELECT messages_snapshot FROM dm_reports WHERE conversation_id = ${seeded.conversationId}`;
    expect(snapshot!.messages_snapshot[0]).not.toHaveProperty("pictures");
  });
});

describe("runDmRewrap", () => {
  it("rewraps every key and leaves every key — and so every message — as it was", async () => {
    const seeded = await seedLegacyConversation();
    await runDmBackfill(quiet);
    const wrappedBefore = (
      await admin<{ dek_wrapped: string }[]>`SELECT dek_wrapped FROM conversations WHERE id = ${seeded.conversationId}`
    )[0]!.dek_wrapped;
    const keyBefore = await storedConversationKey(seeded.conversationId);

    // Every keyed conversation in the database — the earlier tests' too.
    const [keyed] = await admin<{ n: number }[]>`
      SELECT count(*)::int AS n FROM conversations WHERE dek_wrapped IS NOT NULL`;
    expect((await runDmRewrap(quiet)).rewrapped).toBe(keyed!.n);

    const wrappedAfter = (
      await admin<{ dek_wrapped: string }[]>`SELECT dek_wrapped FROM conversations WHERE id = ${seeded.conversationId}`
    )[0]!.dek_wrapped;
    expect(wrappedAfter).not.toBe(wrappedBefore);
    expect(await storedConversationKey(seeded.conversationId)).toEqual(keyBefore);
    expect((await openStoredMessage(seeded.firstId)).bodyRaw).toBe("Gammel hemmelighed");
  });
});
