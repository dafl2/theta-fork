/** What the rule reads: a stream post, or a reply in the thread panel. */
type FollowOnRow = {
  author?: { id: number; isBot?: boolean } | null;
  isAnonymous?: boolean;
  createdAt: string;
  editedAt?: string | null;
  isHidden?: boolean;
  title?: string | null;
  broadcast?: { parent?: unknown } | null;
  state?: string;
};

/** How close a message must follow the one above to join it, as in Slack. */
export const FOLLOW_ON_MS = 5 * 60_000;

/**
 * Whether a channel row continues the one above it: the same named author,
 * within a few minutes, with no divider between them. Slack draws such a
 * message without its avatar and name, so a burst of short lines reads as one.
 *
 * Kept whole: an anonymous post (who wrote it is the question), a bot's (its
 * badge and transcript sit in the header), a titled post (it starts something)
 * and a broadcast (its "from" chip heads the row). Also an edited or held
 * post: its mark belongs beside the time, and floated at the row's top right
 * it would cover the first line of text. A deleted reply's placeholder neither
 * joins nor is joined.
 */
export function isFollowOn(post: FollowOnRow, above: FollowOnRow | undefined, dividerAbove: boolean): boolean {
  if (!above || dividerAbove) return false;
  if (post.state === "removed" || above.state === "removed") return false;
  const author = post.author?.id;
  if (author == null || author !== above.author?.id) return false;
  if (post.isAnonymous || above.isAnonymous || post.author?.isBot) return false;
  if (post.title || post.broadcast?.parent || post.editedAt || post.isHidden) return false;
  const gap = Date.parse(post.createdAt) - Date.parse(above.createdAt);
  return gap >= 0 && gap < FOLLOW_ON_MS;
}
