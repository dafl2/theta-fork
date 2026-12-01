import type { DataContext } from "../../data/context.ts";
import { dmsRepo } from "../../data/index.ts";
import { afterCommit } from "../../db/after-commit.ts";
import { syncBadge } from "../notifications/badge-sync.ts";
import { notifyPostCard } from "../notifications/producers.ts";

/**
 * POSTS AND EVENTS AS CARDS IN THE GROUP CHAT (OSO-1610)
 * theta-internal/plans/superpowers/specs/2026-11-25-post-cards-in-group-chat.md
 *
 * Every new post or event in a group that has a chat appears in that chat as
 * a card: a message that points at the post and stores nothing of it.
 */

/**
 * Write the post's card in its group's chat. Idempotent, and a no-op for a
 * group with no chat or with "Del nye opslag i gruppechatten" off. Returns
 * the card's message id when this call wrote it.
 *
 * `silent` is a post held for review: its card is written at its place in the
 * thread, invisible to everyone the post is, and neither lifts the chat nor
 * pushes. When a moderator lets the post through the card shows where it was,
 * as an approved post notifies nobody today.
 *
 * `push: false` writes the card as news (it lifts the chat and is unread) and
 * leaves the push to the caller: an event's cards, whose push is one per
 * person for the whole event (`notifyEventCards`) and only when it is created.
 */
export async function sharePostInGroupChat(
  ctx: DataContext,
  postId: number,
  opts: { silent?: boolean; push?: boolean } = {},
): Promise<number | null> {
  const messageId = await dmsRepo.insertPostCard(ctx, postId, { bumpsThread: !opts.silent });
  if (messageId != null && !opts.silent && opts.push !== false) {
    await notifyPostCard(ctx, { messageId, postId });
  }
  return messageId;
}

/**
 * "DEL I GRUPPECHATTEN" (OSO-1634): the viewer shares one post into its
 * group's chat by hand, whatever the group's switches say. The card is the
 * one the switch would have written, but it says who shared it ("Peter delte
 * et opslag"), and it pushes the same people but the sharer, in the sharer's
 * name. Not when the sharer is the post's anonymous author: then it is the
 * switch's card exactly, naming nobody.
 *
 * For the sharer it is read by `readPostCards`' rule: at once, unless
 * chat messages they have not read yet sit before it, which stay unread with
 * it rather than being read for them.
 *
 * The caller has checked `can.shareInChat`. `null` when nothing was written
 * (a card for it raced in since).
 */
export async function sharePostInGroupChatByHand(ctx: DataContext, postId: number): Promise<number | null> {
  const messageId = await dmsRepo.insertPostCard(ctx, postId, { bumpsThread: true, sharedBy: ctx.viewer.id });
  if (messageId == null) return null;
  await notifyPostCard(ctx, { messageId, postId, sharerId: ctx.viewer.id });
  await readPostCards(ctx, [postId]);
  return messageId;
}

/**
 * The viewer saw these posts: their cards in the viewer's chats are read, by
 * the rule on `readThroughPostCards`, and the app icon's badge follows once
 * the write is in.
 */
export async function readPostCards(ctx: DataContext, postIds: number[]): Promise<void> {
  const viewer = ctx.viewer.id;
  if (viewer == null) return;
  if (await dmsRepo.readThroughPostCards(ctx, postIds)) {
    afterCommit(ctx.tx, () => syncBadge(viewer));
  }
}
