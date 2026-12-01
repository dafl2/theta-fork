import { keyProvider } from "../src/crypto/dm/kek.ts";
import type { Block } from "../src/lib/body-blocks.ts";
import {
  excerptRef,
  messageRef,
  openMessageText,
  openName,
  openText,
  sealName,
  sealNullable,
  sealText,
  snapshotRef,
  type StoredBlocks,
} from "../src/modules/dms/sealed.ts";
import { admin } from "./factories.ts";

/**
 * READ DM TEXT BACK THE WAY THE APP DOES — for tests that assert on what is
 * STORED. A sealed column is ciphertext; comparing it to words proves
 * nothing, and comparing it to "not the words" proves only that it is not
 * plaintext. These unwrap the conversation key with the test's provider and
 * open the value under its real AAD.
 */
export async function storedConversationKey(conversationId: number): Promise<Buffer | undefined> {
  const [row] = await admin<{ dek_wrapped: string | null }[]>`
    SELECT dek_wrapped FROM conversations WHERE id = ${conversationId}`;
  if (!row?.dek_wrapped) return undefined;
  return (await keyProvider().unwrap([row.dek_wrapped]))[0] ?? undefined;
}

export async function openStoredMessage(id: number): Promise<{
  bodyRaw: string | null;
  bodyHtml: string | null;
  bodyBlocks: Block[] | null;
  actionText: string | null;
}> {
  const [row] = await admin<{
    conversation_id: string;
    body_raw: string | null;
    body_html: string | null;
    body_blocks: StoredBlocks | null;
    action_text: string | null;
  }[]>`
    SELECT conversation_id, body_raw, body_html, body_blocks, action_text FROM messages WHERE id = ${id}`;
  if (!row) throw new Error(`no message ${id}`);
  const conversationId = Number(row.conversation_id);
  return openMessageText(await storedConversationKey(conversationId), id, conversationId, {
    bodyRaw: row.body_raw,
    bodyHtml: row.body_html,
    bodyBlocks: row.body_blocks,
    actionText: row.action_text,
  });
}

export async function openStoredName(conversationId: number): Promise<string | null> {
  const [row] = await admin<{ name: string | null }[]>`
    SELECT name FROM conversations WHERE id = ${conversationId}`;
  return openName(await storedConversationKey(conversationId), conversationId, row?.name ?? null);
}

export async function openStoredExcerpt(notificationId: number): Promise<string | undefined> {
  const [row] = await admin<{ data: Record<string, unknown> }[]>`
    SELECT data FROM notifications WHERE id = ${notificationId}`;
  const excerpt = row?.data["excerpt"];
  if (typeof excerpt !== "string") return undefined;
  const conversationId = Number(row!.data["conversation_id"]);
  return openText(await storedConversationKey(conversationId), excerptRef(notificationId, conversationId), excerpt);
}

/** The snapshot texts of the (first) report filed from a conversation. */
export async function openStoredSnapshotTexts(conversationId: number): Promise<string[]> {
  const [row] = await admin<{ id: string; messages_snapshot: { text: string }[] }[]>`
    SELECT id, messages_snapshot FROM dm_reports WHERE conversation_id = ${conversationId} ORDER BY id LIMIT 1`;
  if (!row) return [];
  const key = await storedConversationKey(conversationId);
  return row.messages_snapshot.map((m, n) =>
    openText(key, snapshotRef(Number(row.id), n, conversationId), m.text),
  );
}

/* ------------------------------------------------ writing sealed fixtures */

type Db = typeof admin;

/** The conversation's key, creating one if it has none — as the first write would. */
export async function fixtureConversationKey(conversationId: number, db: Db = admin): Promise<Buffer> {
  const [row] = await db<{ dek_wrapped: string | null }[]>`
    SELECT dek_wrapped FROM conversations WHERE id = ${conversationId}`;
  if (row?.dek_wrapped) {
    const [key] = await keyProvider().unwrap([row.dek_wrapped]);
    if (key) return key;
  }
  const { key, wrapped } = await keyProvider().newDataKey();
  await db`UPDATE conversations SET dek_wrapped = ${wrapped} WHERE id = ${conversationId}`;
  return key;
}

export interface FixtureMessage {
  seq: number;
  authorId: number | null;
  kind?: "regular" | "system";
  bodyRaw?: string | null;
  bodyHtml?: string | null;
  actionCode?: string | null;
  actionText?: string | null;
  /** Default: now. `null` = held back by a transcode. */
  publishedAt?: Date | null;
  deletedAt?: Date | null;
}

/**
 * DM rows as the app writes them: id first, then every text field sealed
 * under its AAD. Release B's CHECKs (drizzle/0096) refuse the plaintext
 * fixtures this replaces. Returns the ids in the order given.
 */
export async function insertSealedMessages(
  conversationId: number,
  rows: FixtureMessage[],
  db: Db = admin,
): Promise<number[]> {
  const key = await fixtureConversationKey(conversationId, db);
  const ids: number[] = [];
  for (const r of rows) {
    // The column's default (OSO-883), drawn first: the id is in the AAD.
    const [reserved] = await db<{ id: string }[]>`
      SELECT gen_time_public_id('messages'::regclass)::text AS id`;
    const id = Number(reserved!.id);
    await db`
      INSERT INTO messages (id, conversation_id, seq, author_id, kind, body_raw, body_html,
                            action_code, action_text, published_at, deleted_at)
      VALUES (${id}, ${conversationId}, ${r.seq}, ${r.authorId}, ${r.kind ?? "regular"},
              ${sealNullable(key, messageRef(id, conversationId, "body_raw"), r.bodyRaw ?? null)},
              ${sealNullable(key, messageRef(id, conversationId, "body_html"), r.bodyHtml ?? null)},
              ${r.actionCode ?? null},
              ${sealNullable(key, messageRef(id, conversationId, "action_text"), r.actionText ?? null)},
              ${r.publishedAt === undefined ? new Date() : r.publishedAt},
              ${r.deletedAt ?? null})`;
    ids.push(id);
  }
  return ids;
}

/** Snapshot lines as `createReport` writes them, for a report id drawn in advance. */
export async function sealedSnapshot(
  conversationId: number,
  reportId: number,
  lines: { created_at: string; text: string }[],
  db: Db = admin,
): Promise<{ created_at: string; text: string }[]> {
  const key = await fixtureConversationKey(conversationId, db);
  return lines.map((line, n) => ({ ...line, text: sealText(key, snapshotRef(reportId, n, conversationId), line.text) }));
}

/** A conversation name as `renameConversation` stores it. */
export async function setSealedName(conversationId: number, name: string, db: Db = admin): Promise<void> {
  const key = await fixtureConversationKey(conversationId, db);
  await db`UPDATE conversations SET name = ${sealName(key, conversationId, name)} WHERE id = ${conversationId}`;
}

/**
 * A DM notification's excerpt as `insertNotification` stores it: sealed under
 * the notification's own id, so the row is written first (with no excerpt).
 */
export async function setSealedExcerpt(
  notificationId: number,
  conversationId: number,
  text: string,
  db: Db = admin,
): Promise<void> {
  const key = await fixtureConversationKey(conversationId, db);
  const sealed = sealText(key, excerptRef(notificationId, conversationId), text);
  await db`UPDATE notifications SET data = data || jsonb_build_object('excerpt', ${sealed}::text) WHERE id = ${notificationId}`;
}

/* ------------------------------------------------ plaintext, on purpose */

const DM_CHECKS = [
  "conversations_name_shape",
  "messages_text_sealed",
  "notifications_dm_excerpt_sealed",
  "dm_reports_snapshot_sealed",
  "group_bot_traces_dm_transcript_sealed",
];

/**
 * DROP RELEASE B'S CHECKS (drizzle/0096) for a test that needs plaintext DM
 * text in the database — the backfill's, or one proving a value that slipped
 * past them renders as the placeholder. Returns the restore, which puts each
 * back with its own definition and validates it — so plaintext a test left
 * behind fails the run there. Test files run one at a time (vitest.config.ts,
 * `fileParallelism: false`), so no other file sees the gap.
 */
export async function dropDmChecks(): Promise<() => Promise<void>> {
  const found = await admin<{ tbl: string; name: string; def: string }[]>`
    SELECT conrelid::regclass::text AS tbl, conname AS name, pg_get_constraintdef(oid) AS def
      FROM pg_constraint WHERE conname = ANY(${DM_CHECKS})`;
  for (const c of found) await admin.unsafe(`ALTER TABLE ${c.tbl} DROP CONSTRAINT ${c.name}`);
  return async () => {
    for (const c of found) {
      await admin.unsafe(`ALTER TABLE ${c.tbl} ADD CONSTRAINT ${c.name} ${c.def} NOT VALID`);
      // Validated again, as 0096 leaves it (schema-drift compares the definitions).
      await admin.unsafe(`ALTER TABLE ${c.tbl} VALIDATE CONSTRAINT ${c.name}`);
    }
  };
}
