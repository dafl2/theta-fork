/**
 * THE FEED'S "NYE OPSLAG" RULE — the web's arbitration A6
 * (next-app/lib/hooks/useFrozenFeedOrder.ts). Pure, so
 * scripts/check-feed-order.cjs runs it under plain node.
 *
 * A post the poll finds that the list does not show is GENUINELY NEW only if
 * it was created after the list was taken — judged by `post.createdAt`, never
 * `sortedAt`, which is `bumpedAt` under "Seneste kommentarer". An old
 * post bumped up by a new comment is neither counted nor inserted mid-read; it
 * shows in its new place on the next visit (the pill, pull-to-refresh).
 */
type Entry = { sortedAt: string; post: { id: number; createdAt: string } };

/** When the list was taken: the newest `sortedAt` it carries — a post made before that would be in it. */
export function freezeInstant(entries: Entry[]): number {
  let max = 0;
  for (const e of entries) {
    const at = Date.parse(e.sortedAt);
    if (Number.isFinite(at) && at > max) max = at;
  }
  return max;
}

/** How many of `live` are genuinely new against a list showing `shown`, taken at `frozenAt`. */
export function newPostCount(live: Entry[], shown: ReadonlySet<number>, frozenAt: number): number {
  return live.filter((e) => !shown.has(e.post.id) && Date.parse(e.post.createdAt) > frozenAt).length;
}
