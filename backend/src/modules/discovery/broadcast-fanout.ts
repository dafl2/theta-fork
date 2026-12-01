import type { DataContext } from "../../data/context.ts";
import { resolveMentions } from "../content/mentions.ts";
import { contentRepo, discoveryRepo } from "../../data/index.ts";
import { renderBody, type RenderedBody } from "../../lib/markdown.ts";
import { notifyBroadcastPosts } from "../notifications/producers.ts";

/**
 * WHAT A BROADCAST'S BODY MEANS, AND WHO IT REACHES
 *
 * The two halves of a fan-out that are NOT "insert a post": turning the shared
 * body into HTML with its mentions resolved, and turning those mentions into
 * `post_mentions` rows and notifications once the posts exist.
 *
 * THEY ARE HERE BECAUSE THERE ARE TWO FAN-OUT ENTRY POINTS and they must not
 * drift. `discovery/broadcast-job.ts#runBroadcastFanout` is what the route
 * dispatches today; `notifications/jobs.ts#runBroadcastFanoutJob` is what the
 * `theta.broadcast-fanout` queue is wired to for when pg-boss takes over. Both
 * of them called `renderMarkdown(bodyRaw)` with NO mention map and neither
 * called a producer, so `@somebody` in a mass post rendered as plain text,
 * wrote no `post_mentions` row and told nobody — the same bug, twice, and
 * fixing only the one the route happens to use today would have left the other
 * to reintroduce it at the cutover (F-7).
 *
 * ORDER MATTERS. The mentions must be resolved BEFORE the posts are written
 * (the map is what `renderBody` needs) and the rows and notifications
 * AFTER (they need the post ids). Hence two functions rather than one.
 */

export interface RenderedBroadcastBody extends RenderedBody {
  /** Resolved once: every produced post carries the same body. */
  mentionedUserIds: number[];
}

/**
 * The body, rendered with its mentions resolved to real users.
 *
 * The same call `composePost` makes for an ordinary post, so a mass post
 * links a mention exactly as a hand-written post does.
 *
 * `@[alle]` IS DELIBERATELY NOT AUTHORIZED HERE (OSO-681). A broadcast is
 * already the group-wide announcement channel with its own fan-out, and
 * resolving @alle per sub-group would multiply that by members × sub-groups
 * (a parent can broadcast into hundreds). The token stays the literal
 * `@[alle]` in every produced post — the same degradation every other
 * unauthorized context gets — and `renderBody` is simply not handed
 * `mentionsEveryone`. If mass-posts ever want it, wire the flag through here
 * AND bound the fan-out first.
 */
export async function renderBroadcastBody(
  ctx: DataContext,
  bodyRaw: string,
): Promise<RenderedBroadcastBody> {
  const mentions = await resolveMentions(bodyRaw, {
    byIds: (ids) => contentRepo.lookupUserIds(ctx, ids),
  });
  return {
    ...renderBody(bodyRaw, { mentions }),
    mentionedUserIds: mentions.map((m) => m.id),
  };
}

export interface BroadcastFanoutResult {
  /** `(post, user)` pairs written to `post_mentions`. */
  mentionRows: number;
  /** Notifications created. */
  notified: number;
}

/**
 * Everything derived from a fan-out's posts: the `post_mentions` rows and the
 * notifications. RUNS ON THE SYSTEM CONNECTION.
 *
 * Not a choice of convenience: the author is an admin of the PARENT group and
 * is typically not a member of the sub-groups they broadcast into, so the
 * posts they just created are invisible to them the instant they exist —
 * that is why `insertBroadcastPost` cannot use `RETURNING`. The authorisation
 * question was settled by `posts_broadcast_insert` when the rows went in;
 * nothing here decides who may post where.
 *
 * COST. Three statements plus `notifyBatch`'s seven, whatever the fan-out
 * size. The audience stays small by construction: a mention only reaches an
 * active member of that particular sub-group, and `postCreated` (OSO-395) is
 * off by default and turned on per group — so a body naming nobody, posted
 * into groups nobody follows, costs the read-back and the two audience
 * queries that find no work to do.
 *
 * IT NO LONGER RETURNS EARLY WHEN THE BODY NAMES NOBODY. It used to, because a
 * mention was the only notification a new top-level post could produce; there
 * is now a second one whose audience has nothing to do with the body.
 */
export async function fanOutBroadcastNotifications(
  ctx: DataContext,
  input: {
    broadcastId: number;
    authorId: number;
    title: string | null;
    bodyRaw: string;
    mentionedUserIds: number[];
  },
): Promise<BroadcastFanoutResult> {
  const empty: BroadcastFanoutResult = { mentionRows: 0, notified: 0 };

  const created = await discoveryRepo.broadcastPostsForJob(
    ctx,
    input.broadcastId,
  );
  if (created.length === 0) return empty;

  const rows = created.flatMap((post) =>
    input.mentionedUserIds.map((userId) => ({ postId: post.id, userId })),
  );
  if (rows.length > 0) await discoveryRepo.insertPostMentionsForJob(ctx, rows);

  const notified = await notifyBroadcastPosts(ctx, {
    posts: created,
    authorId: input.authorId,
    mentionedUserIds: input.mentionedUserIds,
    title: input.title,
    bodyRaw: input.bodyRaw,
  });

  return { mentionRows: rows.length, notified };
}
