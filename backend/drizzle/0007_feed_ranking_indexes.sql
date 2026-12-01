-- ===========================================================================
-- THE FEED, MADE INDEX-BACKED.
--
-- Hand-written (drizzle-kit generate --custom): partial indexes on an
-- EXPRESSION are not modelled by drizzle-kit and it must not try to revert
-- them. Idempotent, like 0001. It only ADDS: no existing object is altered or
-- dropped.
--
-- WHY. `GET /theta/feed?limit=20` took 27 SECONDS against a synthetic 300k-post
-- corpus (measured; tools/feed-bench/). Four things were wrong, and all four
-- were "the query touches every post in the corpus":
--
--   1. The participation set was found with `author_id = $1 OR EXISTS (…
--      reactions …)`. Two index-scannable arms under one OR is a sequential
--      scan: neither index can be used, so Postgres read all 300k rows — and
--      because row-level security is FORCEd on `posts`, it also called
--      `app_can_see_group_content()` 300k times. That function is
--      SECURITY DEFINER, which makes it un-inlinable, so each call is a real
--      executor invocation: 38µs measured, × 300k = 11 seconds in the RLS
--      filter alone (the plan attributed 13s to that scan node in total).
--
--   2. The ranking key was `CASE WHEN <post is in the participation set>
--      THEN bumped_at ELSE created_at END`. No index can serve that, so every
--      candidate row in every group the viewer belongs to went through a
--      top-N heapsort.
--
--   3. Nothing restricted the scan to the viewer's groups before the sort. The
--      membership test was a hash join applied AFTER the rows had been read.
--
-- The query is rewritten in src/data/content.ts to ask two index-backed
-- questions instead of one un-indexable one, and these are the indexes that
-- answer them.
--
-- NO DENORMALISED `feed_at` COLUMN. The obvious fix — a materialised ranking
-- column maintained on write — cannot express this ranking, because the
-- ranking is VIEWER-DEPENDENT: the same post ranks by `bumped_at` for someone
-- who has taken part in the thread and by `created_at` for everyone else. One
-- column per post cannot hold both. What the rewrite does instead is split the
-- ranking along its own seam — the participation set partitions the candidates
-- into two halves, each of which ranks by a column that already exists — so
-- both halves are plain `ORDER BY <column> DESC LIMIT n` index scans. See
-- `homeFeed` for the argument that the merge of the two halves is exact.
--
-- ALL THREE INDEXES ARE PARTIAL ON THE FEED PREDICATE. A feed item is always a
-- top-level, undeleted, unhidden, group-contained post. That is ~1/3 of
-- `posts` and the predicate is a constant in every feed query, so it belongs
-- in the index rather than in a filter.
-- ===========================================================================

-- The home feed's RECENCY half: the newest posts in one group, for a viewer
-- who has not taken part in them. Driven once per group the viewer is an
-- active member of (a LATERAL over `memberships`), so the number of index
-- scans is the size of the viewer's membership list and the number of rows
-- read is `limit` per group — neither depends on the size of the corpus.
CREATE INDEX IF NOT EXISTS posts_feed_group_created_idx
  ON posts (group_id, created_at DESC, id DESC)
  WHERE deleted_at IS NULL
    AND hidden_at IS NULL
    AND parent_id IS NULL
    AND container_type = 'group';--> statement-breakpoint

-- `sort=newest` on a group feed and on the paged home feed: pinned first, then
-- newest. `(pinned_at IS NULL)` is IN the index because it is the leading sort
-- key — leaving it out is what forced the whole group through a sort, since an
-- index on `created_at` alone cannot serve `ORDER BY (pinned_at IS NULL),
-- created_at DESC`.
CREATE INDEX IF NOT EXISTS posts_feed_group_pinned_created_idx
  ON posts (group_id, (pinned_at IS NULL), created_at DESC, id DESC)
  WHERE deleted_at IS NULL
    AND hidden_at IS NULL
    AND parent_id IS NULL
    AND container_type = 'group';--> statement-breakpoint

-- `sort=recent_comments`: the same shape keyed on `bumped_at`. The existing
-- `posts_group_feed_idx` is (group_id, bumped_at DESC) without the pinned key
-- and without `container_type`, so it could not serve the ORDER BY either.
CREATE INDEX IF NOT EXISTS posts_feed_group_pinned_bumped_idx
  ON posts (group_id, (pinned_at IS NULL), bumped_at DESC, id DESC)
  WHERE deleted_at IS NULL
    AND hidden_at IS NULL
    AND parent_id IS NULL
    AND container_type = 'group';--> statement-breakpoint

-- The participation half's seed. `posts_author_id_created_at_idx` already
-- answers "posts by this viewer", and `reactions_user_id_post_id_key` already
-- answers "posts this viewer reacted to"; the walk UP from those to their
-- thread roots is `parent_id -> id`, which is the primary key. So the seed
-- needs no new index — it needed the OR taken apart, which is a code change.
-- This comment is here so the next reader does not go looking for one.
