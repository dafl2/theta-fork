import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  foreignKey,
  index,
  jsonb,
  pgTable,
  text,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { createdAtOnly, publicPk } from "./_shared.ts";
import { messages } from "./conversations.ts";
import { groups } from "./groups.ts";
import { posts } from "./posts.ts";
import { users } from "./users.ts";

/**
 * ONE ROW PER BOT REPLY ATTEMPT — the debug trace behind
 * `GET /groups/{ref}/bot/traces` (the group's recent attempts, newest first)
 * and behind `GET /posts/{id}/bot/trace` / `GET /messages/{id}/bot/trace`,
 * which are what the "read the transcript" control on an individual bot reply
 * calls. Not live streaming (this platform has no real-time push mechanism at
 * all — no SSE, no WebSocket, no LISTEN/NOTIFY — and the job runs in a
 * separate worker process from the web server, so that would be a much bigger
 * feature); this is the after-the-fact version: the job writes the whole
 * tool-loop transcript here once it's done, a reader opens it whenever they
 * want.
 *
 * `transcript` is the raw `ChatMessage[]` the loop built — system prompt,
 * history, assistant/tool turns, final answer — dumped as JSON, deliberately
 * unshaped further. This is a debug log, not a product surface with its own
 * evolving contract.
 */
export const groupBotTraces = pgTable(
  "group_bot_traces",
  {
    id: publicPk("group_bot_traces"),
    groupId: bigint({ mode: "number" }).notNull(),
    botUserId: bigint({ mode: "number" }).notNull(),
    /** `"feed"` or `"dm"` — `modules/llm-bot/job.ts`'s payload kind, verbatim. */
    kind: text().notNull(),
    /** `false` means the fallback reply was used — the transcript still shows why. */
    succeeded: boolean().notNull(),
    transcript: jsonb().notNull(),
    /**
     * THE REPLY THIS TRANSCRIPT PRODUCED — exactly one of the two is set, and
     * which one is `kind`'s business (`"feed"` → `postId`, `"dm"` →
     * `messageId`). Nullable because the trace pre-dates the per-reply
     * viewer: rows written before 0036 name no reply and never will, and the
     * per-reply routes answer 404 for a bot post that has none.
     *
     * This is also why `job.ts` posts the reply BEFORE it writes the trace —
     * the id does not exist until it has. Both run in the one job transaction,
     * so a trace is never orphaned from the reply it names.
     */
    postId: bigint({ mode: "number" }),
    messageId: bigint({ mode: "number" }),
    ...createdAtOnly,
  },
  (t) => [
    foreignKey({
      name: "group_bot_traces_group_id_fkey",
      columns: [t.groupId],
      foreignColumns: [groups.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "group_bot_traces_bot_user_id_fkey",
      columns: [t.botUserId],
      foreignColumns: [users.id],
    }).onDelete("cascade"),
    // CASCADE on both, like every other FK here: a deleted post or message
    // takes its transcript with it. There is nothing to read a trace against
    // once the reply it explains is gone.
    foreignKey({
      name: "group_bot_traces_post_id_fkey",
      columns: [t.postId],
      foreignColumns: [posts.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "group_bot_traces_message_id_fkey",
      columns: [t.messageId],
      foreignColumns: [messages.id],
    }).onDelete("cascade"),
    // The one read this table serves: a group's most recent traces.
    // `.nullsFirst()` because that is what a bare `DESC` means in SQL, and
    // drizzle-kit records `NULLS LAST` without it (see `group_invite_link_joins`
    // in db/schema/groups.ts for the same fix, same reason).
    index("group_bot_traces_group_id_created_at_idx").on(
      t.groupId,
      t.createdAt.desc().nullsFirst(),
    ),
    // UNIQUE, not a plain index: the per-reply routes read at most one row,
    // and one reply having two transcripts would mean the job ran twice for
    // it. Postgres treats NULLs as distinct, so the unset side of every row
    // costs nothing here.
    uniqueIndex("group_bot_traces_post_id_key").on(t.postId),
    uniqueIndex("group_bot_traces_message_id_key").on(t.messageId),
    // A DM transcript is the conversation's history: sealed (drizzle/0096).
    check("group_bot_traces_dm_transcript_sealed", sql`${t.kind} <> 'dm' OR ${t.transcript} ? 'enc'`),
  ],
);
