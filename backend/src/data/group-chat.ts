import { and, count, eq, isNull, sql } from "drizzle-orm";
import { conversations, messages } from "../db/schema/index.ts";
import type { DataContext } from "./context.ts";

/**
 * A GROUP'S OWN CHAT (OSO-1016): one conversation per group whose seats are
 * the group's active members — `conversations.group_id`, kept so by the seat
 * trigger on `memberships` (drizzle/0097). Any group's admin turns it on, and
 * may delete it again (OSO-1693, drizzle/0174).
 */

/**
 * The group's chat, if the viewer has a seat in it. Under `conversations_select`
 * (participants only), so a viewer who is not a member gets `null` — the same
 * answer as "there is no chat", which is all a non-member may learn.
 */
export async function groupChatFor(
  ctx: DataContext,
  groupId: number,
): Promise<{ id: number } | null> {
  const [row] = await ctx.tx
    .select({ id: conversations.id })
    .from(conversations)
    .where(eq(conversations.groupId, groupId))
    .limit(1);
  return row ?? null;
}

/** Create the chat and seat every active member — `app_create_group_chat` (0097). Idempotent. */
export async function createGroupChat(ctx: DataContext, groupId: number): Promise<number> {
  const rows = await ctx.tx.execute(sql`SELECT app_create_group_chat(${groupId}) AS id`);
  return Number((rows as unknown as { id: string | number }[])[0]!.id);
}

/**
 * The messages a delete would take with it, deleted ones left out: what the
 * admin page's warning counts. Not `conversations.message_count`, which is the
 * `seq` counter and never goes down.
 */
export async function liveMessageCount(ctx: DataContext, conversationId: number): Promise<number> {
  const [row] = await ctx.tx
    .select({ n: count() })
    .from(messages)
    .where(and(eq(messages.conversationId, conversationId), isNull(messages.deletedAt)));
  return row?.n ?? 0;
}

type DeleteOutcome = "deleted" | "none" | "reported" | "in_call";

/** Delete the chat — `app_delete_group_chat` (0174). Refused while a report on it is pending or a call runs. */
export async function deleteGroupChat(ctx: DataContext, groupId: number): Promise<DeleteOutcome> {
  const rows = await ctx.tx.execute(sql`SELECT app_delete_group_chat(${groupId}) AS outcome`);
  return (rows as unknown as { outcome: DeleteOutcome }[])[0]!.outcome;
}
