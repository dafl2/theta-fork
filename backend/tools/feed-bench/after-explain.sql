-- The AFTER plan: the rewritten discovery query from `homeFeed`
-- (src/data/content.ts#homeFeedQuery), run as the application role with the
-- RLS viewer set, exactly as a request runs it. Compare with
-- baseline-explain.sql.
\set ON_ERROR_STOP on
\timing on

SET ROLE theta_app;
BEGIN;
SELECT set_config('app.user_id', '1', true);

EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, SUMMARY)
WITH RECURSIVE
viewer_groups AS MATERIALIZED (
  SELECT m.group_id FROM memberships m
   WHERE m.user_id = 1 AND m.status = 'active'
),
touched_seed AS MATERIALIZED (
  SELECT tp.id, tp.parent_id, tp.group_id, tp.bumped_at,
         tp.deleted_at, tp.hidden_at, tp.container_type
    FROM posts tp
   WHERE tp.author_id = 1
     AND tp.deleted_at IS NULL
     AND tp.container_type = 'group'
     AND tp.group_id IN (SELECT group_id FROM viewer_groups)
  UNION ALL
  SELECT tp.id, tp.parent_id, tp.group_id, tp.bumped_at,
         tp.deleted_at, tp.hidden_at, tp.container_type
    FROM reactions rx
    JOIN posts tp ON tp.id = rx.post_id
   WHERE rx.user_id = 1
     AND tp.deleted_at IS NULL
     AND tp.container_type = 'group'
     AND tp.group_id IN (SELECT group_id FROM viewer_groups)
),
touched AS (
  SELECT id, parent_id, group_id, bumped_at,
         deleted_at, hidden_at, container_type
    FROM touched_seed
  UNION
  SELECT anc.id, anc.parent_id, anc.group_id, anc.bumped_at,
         anc.deleted_at, anc.hidden_at, anc.container_type
    FROM posts anc
    JOIN touched t ON anc.id = t.parent_id
   WHERE t.parent_id IS NOT NULL
),
touched_roots AS MATERIALIZED (
  SELECT id, group_id, bumped_at, deleted_at, hidden_at, container_type
    FROM touched
   WHERE parent_id IS NULL
),
by_bumped AS (
  SELECT tr.id, tr.bumped_at AS feed_at
    FROM touched_roots tr
   WHERE tr.deleted_at IS NULL
     AND tr.hidden_at IS NULL
     AND tr.container_type = 'group'
     AND TRUE
     AND tr.group_id IN (SELECT group_id FROM viewer_groups)
   ORDER BY tr.bumped_at DESC, tr.id DESC
   LIMIT 20
),
by_created AS (
  SELECT c.id, c.created_at AS feed_at
    FROM viewer_groups vg
    CROSS JOIN LATERAL (
      SELECT p.id, p.created_at
        FROM posts p
       WHERE p.group_id = vg.group_id
         AND p.deleted_at IS NULL AND p.hidden_at IS NULL
         AND p.parent_id IS NULL AND p.container_type = 'group'
         AND TRUE
         AND p.id NOT IN (SELECT id FROM touched_roots)
       ORDER BY p.created_at DESC, p.id DESC
       LIMIT 20
    ) c
)
SELECT id, feed_at
  FROM (
    SELECT id, feed_at FROM by_bumped
    UNION ALL
    SELECT id, feed_at FROM by_created
  ) merged
 ORDER BY feed_at DESC, id DESC
 LIMIT 20;

COMMIT;
RESET ROLE;
