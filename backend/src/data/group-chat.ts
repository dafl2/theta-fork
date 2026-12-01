import { eq, sql } from "drizzle-orm";
import { conversations } from "../db/schema/index.ts";
import type { DataContext } from "./context.ts";

/**
 * A GROUP'S OWN CHAT (OSO-1016): one conversation per group whose seats are
 * the group's active members — `conversations.group_id`, kept so by the seat
 * trigger on `memberships` (drizzle/0097). Any group's admin turns it on; it
 * is not turned off again.
 */

/**
 * The group's chat, if the viewer has a seat in it. Under `conversations_select`
 * (participants only), so a viewer who is not a member gets `null` — the same
 * answer as "there is no chat", which is all a non-member may learn.
 */
export async function groupChatFor(
  ctx: DataContext,
  groupId: number,
): Promise<{ id: number; messageCount: number } | null> {
  const [row] = await ctx.tx
    .select({ id: conversations.id, messageCount: conversations.messageCount })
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
