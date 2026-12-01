/**
 * What is new to the reader, and the baseline it is measured from — ONE copy
 * for the web (`lib/hooks/usePostReads`) and Native (`mobile/src/post`), so a
 * feed card and the post opened from it can never disagree (OSO-633). Pure:
 * no React, no fetching.
 */

/** The shape both the web's and Native's comments satisfy. */
export interface UnreadCandidate {
  createdAt: string;
  author: { id: number } | null;
  state?: string | null;
}

/**
 * Is `comment` new to the viewer — newer than `since` (an ISO stamp or epoch
 * ms) and not the viewer's own? A tombstone is nobody's news; the server's
 * unread count skips it too.
 */
export function isUnreadComment(comment: UnreadCandidate, viewerId: number | null, since: string | number): boolean {
  const at = typeof since === "number" ? since : Date.parse(since);
  return comment.state !== "removed" && Date.parse(comment.createdAt) > at && comment.author?.id !== viewerId;
}

/**
 * postId -> the baseline a home-feed card froze. Opening the post from the
 * card keeps the card's highlights on the post page, though the card's dwell
 * has usually moved the server's mark past them by then. The post page drops
 * it once it has frozen its own baseline.
 */
const carried = new Map<number, { since: string; at: number }>();
/** An open that never reached its page leaves nothing behind for long. */
const CARRY_MS = 60_000;

export function carryBaseline(postId: number, since: string): void {
  carried.set(postId, { since, at: Date.now() });
}

/** The earlier of the server's mark and a carried one: what is new to this visit. */
export function baselineFor(postId: number, mark: string | null): string | null {
  const entry = carried.get(postId);
  const c = entry && Date.now() - entry.at < CARRY_MS ? entry.since : null;
  return c != null && mark != null && Date.parse(c) < Date.parse(mark) ? c : mark;
}

export function dropBaseline(postId: number): void {
  carried.delete(postId);
}

/** Signed out, or a test's fresh start: nothing carried survives. */
export function forgetBaselines(): void {
  carried.clear();
}

/** How long a post page waits for its own fresh read before marking the post read anyway. */
export const MARK_ANYWAY_MS = 5000;
/** Shorter than this, an unmount is StrictMode's instant re-run, not the reader leaving. */
const LEFT_MS = 300;

/**
 * A post page marks its post read only once it has decided what is new — a
 * mark sent first would come back in the very read that decides it, and light
 * nothing. This is the wait for that read: `markAnyway` runs after
 * MARK_ANYWAY_MS, so a read stuck on a bad connection does not keep the post
 * unread. The returned stop says whether the reader spent real time on the
 * page, so a reader who leaves before the read still marks it, as opening a
 * post always did.
 */
export function waitForFreshRead(markAnyway: () => void): () => boolean {
  const opened = Date.now();
  const timer = setTimeout(markAnyway, MARK_ANYWAY_MS);
  return () => {
    clearTimeout(timer);
    return Date.now() - opened >= LEFT_MS;
  };
}
