-- The BEFORE plan: the discovery query as `homeFeed` emitted it on
-- port/integration (src/data/content.ts:267), run as the application role with
-- the RLS viewer set, exactly as a request runs it.
\set ON_ERROR_STOP on
\timing on

SET ROLE theta_app;
BEGIN;
SELECT set_config('app.user_id', '1', true);

EXPLAIN (ANALYZE, BUFFERS, COSTS OFF, SUMMARY)
WITH RECURSIVE touched AS (
  SELECT tp.id, tp.parent_id
    FROM posts tp
   WHERE tp.deleted_at IS NULL
     AND tp.container_type = 'group'
     AND (
       tp.author_id = 1
       OR EXISTS (
         SELECT 1 FROM reactions rx
          WHERE rx.post_id = tp.id AND rx.user_id = 1
       )
     )
  UNION
  SELECT anc.id, anc.parent_id
    FROM posts anc
    JOIN touched t ON anc.id = t.parent_id
),
touched_roots AS (
  SELECT id FROM touched WHERE parent_id IS NULL
)
SELECT fp.id
  FROM posts fp
 WHERE fp.deleted_at IS NULL
   AND fp.hidden_at IS NULL
   AND fp.parent_id IS NULL
   AND fp.container_type = 'group'
   AND EXISTS (
     SELECT 1 FROM memberships m
      WHERE m.group_id = fp.group_id AND m.user_id = 1 AND m.status = 'active'
   )
   AND true
 ORDER BY (
   CASE WHEN fp.id IN (SELECT id FROM touched_roots)
     THEN fp.bumped_at ELSE fp.created_at END
 ) DESC, fp.id DESC
 LIMIT 20;

COMMIT;
RESET ROLE;
