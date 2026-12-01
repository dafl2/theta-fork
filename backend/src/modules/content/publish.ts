import type { DataContext } from "../../data/index.ts";
import { botsRepo, contentRepo, eventsRepo, moderationRepo, producersRepo } from "../../data/index.ts";
import {
  notifyCommentCreated,
  notifyPostCreated,
} from "../notifications/producers.ts";
import { enqueue, QUEUES } from "../notifications/queue.ts";
import { onCommentPublished, onPostPublished } from "../interop/apps/events.ts";
import { sharePostInGroupChat } from "../dms/post-cards.ts";

/**
 * WHAT HAPPENS WHEN A POST BECOMES VISIBLE — one function, one owner (OSO-490)
 *
 * Until now "a post was created" and "a post became visible" were the same
 * instant, so the after-effects of the second lived inline in the route that
 * did the first: `notifyPostCreated` in `routes/v1/groups.ts`,
 * `notifyCommentCreated` + `refreshThreadCounters` in `routes/v1/posts.ts`.
 *
 * OSO-490 splits the two. A post carrying a video that is still transcoding is
 * INSERTED now and becomes visible LATER, when the worker finishes — possibly
 * minutes later, possibly after the author has closed the window. Everything
 * that used to fire at insert time has to fire at THAT moment instead, and it
 * has to fire exactly once no matter which of two callers gets there first:
 * the route (nothing pending) or the transcode job (`settleReferrers`).
 *
 * THE GUARD IS THE WHOLE DESIGN
 * `published_at IS NULL` is tested and set in ONE statement, and the
 * after-effects run only if that statement claimed the row. Two attachments
 * finishing concurrently, a job retry (delivery is at-least-once), a route
 * racing a job — all of them lose the race harmlessly rather than sending a
 * second notification for one post.
 *
 * That is why `published_at` has EXACTLY ONE WRITER, which is this function.
 * The issue's §2 also suggested stamping it at insert for a post with nothing
 * pending; that cannot work, because a row inserted with `published_at` set
 * can never pass this guard and its after-effects would never run at all. The
 * insert leaves it NULL and the route calls straight through to here, inside
 * the same transaction, so an ordinary post behaves exactly as it always did.
 *
 * TIME IS REWRITTEN, ON PURPOSE
 * `created_at` and `bumped_at` are moved to the publish instant along with
 * `published_at`. A post that waited four minutes for a transcode is a post
 * from the moment it appeared, not from the moment it was typed — otherwise it
 * arrives in the feed already four minutes stale, below things the reader has
 * seen, and "new since last seen" skips it. Every ordering the product exposes
 * — newest, digests, push, unread — reads those two columns, so moving them is
 * how all of them agree without any of them learning a new rule.
 *
 * PUBLISHED IS NOT UNHIDDEN
 * `published_at` and `hidden_at` are orthogonal in both directions. A post held
 * for moderation is PUBLISHED — nothing is transcoding — and merely hidden; a
 * post waiting on a video is UNPUBLISHED and not hidden. `held` is therefore
 * passed in by the caller that computed the moderation verdict rather than
 * re-derived here, and it keeps suppressing notifications exactly as it did
 * inline (quirk NP5: a held post notifies nobody until it is approved).
 */

export interface PublishPostInput {
  postId: number;
  /** The author, for the notifications. */
  actorId: number;
  /**
   * The moderation verdict's `hold`, from the caller that computed it. A held
   * post is published and hidden: its counters move, its notifications do not.
   */
  held?: boolean;
}

/**
 * Make a post visible and run its after-effects, exactly once.
 *
 * Returns `true` if THIS call published it, `false` if it was already
 * published — so a caller (the job) can tell a real publish from a no-op
 * without a second read.
 */
export async function publishPost(
  ctx: DataContext,
  input: PublishPostInput,
): Promise<boolean> {
  const claimed = await contentRepo.claimPostForPublish(ctx, input.postId);
  if (!claimed) return false;

  if (claimed.parentId == null) {
    if (!input.held) {
      await notifyPostCreated(ctx, {
        postId: input.postId,
        actorId: input.actorId,
      });
      await maybeEnqueueBotReply(ctx, {
        groupId: claimed.groupId,
        postId: input.postId,
        actorId: input.actorId,
      });
      // Installed apps are told to refresh (`dk.theta.group.posted`).
      await onPostPublished(ctx, { postId: input.postId, rootId: input.postId });
    }
    // Its card in the group's chat (OSO-1610). A held post's is written too,
    // at its place in the thread, and is as hidden as the post is.
    await sharePostInGroupChat(ctx, input.postId, { silent: input.held ?? false });
    return true;
  }

  // A comment: reply, the group-wide opt-in and co-comment, then mentions, in
  // one call — then the thread's denormalised counters. A held comment must
  // not bump the post it is waiting on, which is the `bump` flag, not a second
  // code path.
  //
  // NO `post_reads` advance here, on purpose (OSO-622). This function also
  // runs minutes later from the transcode job — as the author — and moving
  // the author's mark to the PUBLISH instant would stamp comments other
  // people wrote during the encode as seen. The advance lives in the comment
  // ROUTE, at the moment the author actually pressed send.
  await notifyCommentCreated(ctx, {
    commentId: input.postId,
    actorId: input.actorId,
    held: input.held ?? false,
  });
  await contentRepo.refreshThreadCounters(ctx, claimed.rootId, {
    bump: !(input.held ?? false),
  });
  if (!(input.held ?? false)) {
    await maybeEnqueueBotReply(ctx, {
      groupId: claimed.groupId,
      postId: input.postId,
      actorId: input.actorId,
    });
    // A comment on a post a connected app made: the app hears about it
    // (contracts §5, `dk.theta.post.commented`). Nothing with THETA_INTEROP off.
    await onCommentPublished(ctx, { commentId: input.postId, rootId: claimed.rootId });
    await onPostPublished(ctx, { postId: input.postId, rootId: claimed.rootId });
  }
  return true;
}

/**
 * Enqueue the group's bot to reply, when — and only when — the post that
 * just became visible actually @mentions it. Gated the same way the
 * notifications above are (`held` suppresses both): a post awaiting
 * moderation must not have the bot answer it before an admin has even seen
 * it.
 *
 * `botUserId === input.actorId` is the self-mention guard — a bot can never
 * @mention itself into a reply loop, because it is the one thing this check
 * refuses regardless of who else is mentioned.
 */
async function maybeEnqueueBotReply(
  ctx: DataContext,
  input: { groupId: number; postId: number; actorId: number },
): Promise<void> {
  /**
   * IN AN EVENT'S DISCUSSION, THE BOT OF ANY GROUP THE EVENT IS SHARED IN
   * (2026-10-07): a group's bot may write wherever its group may, and an event
   * shared in the group is such a place. Each bot that was @mentioned answers.
   */
  const eventId = await moderationRepo.eventIdOfPost(ctx, input.postId);
  const groupIds =
    eventId == null ? [input.groupId] : (await eventsRepo.eventWriteRules(ctx, eventId)).groupIds;
  const mentioned = await producersRepo.mentionedUserIds(ctx, input.postId);
  for (const groupId of groupIds) {
    await enqueueBotIfMentioned(ctx, { groupId, postId: input.postId, actorId: input.actorId }, mentioned);
  }
}

async function enqueueBotIfMentioned(
  ctx: DataContext,
  input: { groupId: number; postId: number; actorId: number },
  mentioned: number[],
): Promise<void> {
  const botUserId = await botsRepo.findEnabledBotUserId(ctx, input.groupId);
  if (!botUserId || botUserId === input.actorId) return;
  if (!mentioned.includes(botUserId)) return;

  /**
   * `startAfterSeconds: 2` — long enough for the caller's transaction to
   * commit, as notification pushes did before they moved to
   * `afterCommit` (`db/after-commit.ts`). `enqueue` is not transactional: it goes to
   * pg-boss on its own connection, so without the delay the worker can claim
   * this job before the post it names is committed, and the bot answers a
   * thread it cannot read yet. The job's own `history.length === 0` guard is
   * the backstop; this is what stops the race from happening in the first
   * place.
   */
  await enqueue(
    QUEUES.botReply,
    { kind: "feed", groupId: input.groupId, botUserId, mentioningPostId: input.postId },
    { retryLimit: 0, startAfterSeconds: 2 },
  );
}
