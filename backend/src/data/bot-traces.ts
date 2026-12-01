import { and, desc, eq, inArray, lt, ne, type SQL } from "drizzle-orm";
import { conversationKeys, ensureConversationKey } from "../crypto/dm/keys.ts";
import { groupBotTraces, messages } from "../db/schema/index.ts";
import { isSealedJson, openJson, sealJson, transcriptRef } from "../modules/dms/sealed.ts";
import type { DataContext } from "./context.ts";
import { reservePublicId } from "./public-ids.ts";

/**
 * The after-the-fact bot-reply debug log. Two reads, and they answer
 * different questions:
 *
 *   - `listRecentBotTraces` — the group's recent attempts, newest first, for
 *     the bot admin page. Includes attempts whose reply nobody has found.
 *   - `findBotTraceForPost` / `findBotTraceForMessage` — the transcript
 *     behind ONE reply, for the control that sits on that reply.
 *
 * All three sit at the same RLS floor as `group_bots` (`group_bot_traces_all`,
 * 0035): anyone who can see the group's content. See `db/schema/bot-traces.ts`
 * for why this exists at all instead of live streaming.
 */

export interface GroupBotTraceRow {
  id: number;
  /**
   * Selected for the two PER-REPLY reads, which reach a trace through a post
   * or a message and so have no group in hand — they need one to ask whether
   * the viewer administers it before deciding to show the persona. See
   * `modules/llm-bot/serialize.ts`.
   */
  groupId: number;
  kind: string;
  succeeded: boolean;
  transcript: unknown;
  createdAt: Date;
}

export async function insertBotTrace(
  ctx: DataContext,
  input: {
    groupId: number;
    botUserId: number;
    kind: string;
    succeeded: boolean;
    transcript: unknown;
    /** The reply this transcript produced — exactly one, per `kind`. */
    postId?: number;
    messageId?: number;
    /**
     * `kind: "dm"` only. A DM transcript IS the conversation's history, so it
     * is sealed under that conversation's key (DM spec §2, E3) — as
     * `{"enc": "dm1.…"}`, with the trace's own id in the AAD, which is why
     * the id is drawn first (`gen_public_id`, the column's default, OSO-883).
     */
    conversationId?: number;
  },
): Promise<void> {
  const id = await reservePublicId(ctx, "group_bot_traces");

  const conversationId = input.kind === "dm" ? input.conversationId : undefined;
  const key = conversationId !== undefined ? await ensureConversationKey(ctx, conversationId) : null;

  await ctx.tx.insert(groupBotTraces).values({
    id,
    groupId: input.groupId,
    botUserId: input.botUserId,
    kind: input.kind,
    succeeded: input.succeeded,
    transcript:
      conversationId === undefined || key === null
        ? input.transcript
        : sealJson(key, transcriptRef(id, conversationId), input.transcript),
    postId: input.postId ?? null,
    messageId: input.messageId ?? null,
  });
}

const MAX_TRACES = 50;

/**
 * The group's most recent traces, newest first — capped, this is a debug view,
 * not a paged listing. FEED traces only: a 'dm' trace's transcript is one
 * member's private conversation with the bot and belongs to that conversation
 * (`GET /messages/{id}/bot/trace`), never to the group (drizzle/0064 enforces
 * the same in RLS).
 */
export async function listRecentBotTraces(
  ctx: DataContext,
  groupId: number,
): Promise<GroupBotTraceRow[]> {
  return ctx.tx
    .select({
      id: groupBotTraces.id,
      groupId: groupBotTraces.groupId,
      kind: groupBotTraces.kind,
      succeeded: groupBotTraces.succeeded,
      transcript: groupBotTraces.transcript,
      createdAt: groupBotTraces.createdAt,
    })
    .from(groupBotTraces)
    .where(and(eq(groupBotTraces.groupId, groupId), ne(groupBotTraces.kind, "dm")))
    .orderBy(desc(groupBotTraces.createdAt))
    .limit(MAX_TRACES);
}

/**
 * The one trace behind one reply, or `null` — which is the ordinary answer for
 * any bot post written before 0036 gave the row somewhere to point, and for
 * every post a bot did not write. Both callers turn `null` into a 404; the
 * caller has already established that the viewer may read the reply itself.
 */
export async function findBotTraceForPost(
  ctx: DataContext,
  postId: number,
): Promise<GroupBotTraceRow | null> {
  return findOne(ctx, eq(groupBotTraces.postId, postId));
}

export async function findBotTraceForMessage(
  ctx: DataContext,
  messageId: number,
): Promise<GroupBotTraceRow | null> {
  return findOne(ctx, eq(groupBotTraces.messageId, messageId));
}

async function findOne(
  ctx: DataContext,
  where: SQL,
): Promise<GroupBotTraceRow | null> {
  const rows = await ctx.tx
    .select({
      id: groupBotTraces.id,
      groupId: groupBotTraces.groupId,
      kind: groupBotTraces.kind,
      succeeded: groupBotTraces.succeeded,
      transcript: groupBotTraces.transcript,
      createdAt: groupBotTraces.createdAt,
      // A DM trace is opened with its reply's conversation key.
      conversationId: messages.conversationId,
    })
    .from(groupBotTraces)
    .leftJoin(messages, eq(messages.id, groupBotTraces.messageId))
    .where(where)
    .limit(1);
  const row = rows[0];
  if (!row) return null;
  const { conversationId, ...trace } = row;
  if (trace.kind !== "dm" || conversationId == null || !isSealedJson(trace.transcript)) return trace;
  const key = (await conversationKeys(ctx, [conversationId])).get(conversationId);
  return {
    ...trace,
    transcript: openJson<unknown>(key, transcriptRef(trace.id, conversationId), trace.transcript, []),
  };
}

/**
 * Delete up to `limit` traces written before `cutoff` (OSO-701): the privacy
 * policy keeps a transcript, which quotes other members' posts verbatim, for
 * 90 days. No table references a trace, so nothing is orphaned.
 * `runPurgeExpiredDataJob`.
 */
export async function deleteOldBotTracesForJob(
  ctx: DataContext,
  cutoff: Date,
  limit: number,
): Promise<number> {
  const batch = ctx.tx
    .select({ id: groupBotTraces.id })
    .from(groupBotTraces)
    .where(lt(groupBotTraces.createdAt, cutoff))
    .limit(limit);
  const rows = await ctx.tx
    .delete(groupBotTraces)
    .where(inArray(groupBotTraces.id, batch))
    .returning({ id: groupBotTraces.id });
  return rows.length;
}
