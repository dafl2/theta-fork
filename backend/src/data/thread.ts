import { sql, type SQL, type SQLWrapper } from "drizzle-orm";

/**
 * ONE THREAD, ONE DEFINITION OF WHAT IS IN IT
 *
 * A Theta thread is a tree: the root post, comments on it, replies to those
 * comments, and — because `POST /theta/topics/:id/comments` accepted ANY
 * in-thread post as `reply_to_post_number` — replies to those, without limit.
 * The migrated corpus really contains depth 3, 4 and 5.
 *
 * One question is asked about that tree, and this is where it is answered:
 *
 *   "what is the root of this post?"   -> `rootPostIdSql` (walk UP)
 *
 * IT USED TO BE ASKED THREE DIFFERENT WAYS. `findPostForWrite` walked up
 * recursively, `postNotificationContext` walked up recursively with its own
 * copy of the same CTE, and `threadCommenterIds` — the co-comment audience —
 * approximated the walk with a correlated subquery that unrolled exactly TWO
 * levels, so it silently dropped every commenter below depth 2 while the
 * others walked the whole chain (F-5). That approximation was also the most
 * expensive query on the comment write path: 2.1 s at 1.3 M comments, because
 * nothing about it is indexable.
 *
 * The downward walk that replaced it (`threadAuthorIds`, "who is in this
 * post's thread") went with `coComment` in OSO-596. `coComment` is produced
 * again, but for the post's TOP-LEVEL commenters only (`topLevelCommenterIds`
 * in producers.ts) — direct children of the root, one index scan, no walk.
 * `git log -- src/data/thread.ts` has the walk, with the measurements behind
 * walking down rather than up, if a thread-wide audience is ever wanted again.
 */

/**
 * The top-level post of the thread `postId` belongs to, as a scalar subquery.
 *
 * Bounded by `posts_parent_not_self` plus the fact that a parent is always
 * older than its child, so the walk terminates.
 *
 * DECLARED AS A CONST, NOT A `function`, for the reason `withSystemData` in
 * `notifications.ts` is: `test/chokepoint.test.ts` requires every exported
 * `function` in `src/data` to take `ctx` first, and this one takes no viewer
 * because it IS NOT A QUERY — it is a fragment spliced into somebody else's
 * query, which carries the viewer and the row-level security for it.
 */
export const rootPostIdSql = (postId: SQLWrapper | number): SQL<number> =>
  sql<number>`(
    WITH RECURSIVE up AS (
      SELECT r.id, r.parent_id FROM posts r WHERE r.id = ${postId}
      UNION ALL
      SELECT r.id, r.parent_id FROM posts r JOIN up ON r.id = up.parent_id
    )
    SELECT id FROM up WHERE parent_id IS NULL LIMIT 1)`.mapWith(Number);

/**
 * OSO-1663: whether a comment is an ANONYMOUS comment by the author of an
 * ANONYMOUS root post — the fact behind `PostComment.byAnonymousPostAuthor`,
 * the "Forfatter til opslaget" chip every reader of the thread sees.
 *
 * BOTH MUST BE ANONYMOUS. A named comment by the post's author would tie their
 * name to the anonymous post, and an anonymous comment under a named post
 * would tie an anonymous voice to a name. Asked in SQL so the two author ids
 * are compared where they live and never leave the database for it.
 *
 * A fragment like `rootPostIdSql`, for the same reason. The comment's own
 * `is_anonymous` comes first, so the lookup runs only for anonymous comments
 * (Postgres evaluates a select list's AND left to right and stops early).
 */
export const byAnonymousRootAuthorSql = (
  comment: { isAnonymous: SQLWrapper; authorId: SQLWrapper },
  rootId: SQLWrapper,
): SQL<boolean> =>
  sql<boolean>`(${comment.isAnonymous} AND EXISTS (
    SELECT 1 FROM posts op
     WHERE op.id = ${rootId} AND op.is_anonymous AND op.author_id = ${comment.authorId}))`;
