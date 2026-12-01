/**
 * ============================================================================
 * IDS THE VIEWER WROTE, THIS TAB, THIS SESSION
 * ============================================================================
 *
 * A comment or reply the reader just posted has to be visible to THEM
 * immediately, regardless of the default-visibility rule (OSO-646) that would
 * otherwise fold it behind a gap button the moment it isn't among the first 3
 * — collapsing a comment the instant its author finishes writing it would
 * read as "did that not send?".
 *
 * NOT `unreadIds` (OSO-622): that is server-computed, "new since my last
 * visit", home-feed only, and frozen per mount. NOT `pendingLocal` in
 * `lib/thread.ts` either: that is write-echo protection and is deliberately
 * forgotten the moment the server confirms the row — often under a second,
 * since the thread polls at 1 Hz. This lives for the rest of the tab's life.
 * A reload folds the comment back like anyone else's, which is the point:
 * the guarantee is "you just wrote this", not a permanent mark, and a fresh
 * page load has no memory of who wrote what.
 *
 * A module-level store, not query-cache state: it is UI-only (visibility),
 * never sent anywhere, and both the top-level composer (`PostCard`) and the
 * reply composer (`CommentComposer`) write through the one mutation hook
 * that already touches every comment written (`useCreateComment`) — so
 * marking it there covers both without either composer knowing this exists.
 * `useSyncExternalStore` (via `lib/hooks/useOwnComments.ts`) is how
 * components read it, the same shape as `lib/threadFocus.ts`.
 */

const ownIds = new Set<number>();
const listeners = new Set<() => void>();

/** Idempotent — marking an id already in the set is a no-op, not a re-render. */
export function markOwnComment(id: number): void {
  if (ownIds.has(id)) return;
  ownIds.add(id);
  for (const listener of listeners) listener();
}

export function subscribeToOwnComments(onChange: () => void): () => void {
  listeners.add(onChange);
  return () => listeners.delete(onChange);
}

export function ownCommentIds(): ReadonlySet<number> {
  return ownIds;
}

const EMPTY: ReadonlySet<number> = new Set();

/** The server never renders a locally-written comment, so the server
 *  snapshot is always empty. */
export function serverOwnCommentIds(): ReadonlySet<number> {
  return EMPTY;
}

/** Test seam. Nothing in the app clears this outside a reload. */
export function __resetOwnComments(): void {
  ownIds.clear();
}
