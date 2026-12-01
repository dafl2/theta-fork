-- ===========================================================================
-- A MEMBERSHIP CHANGE RESYNCS ITS OWN PERSON, NOT THE WHOLE GROUP (OSO-942)
-- ===========================================================================
--
-- 0010's row trigger answered every write to `memberships` by deleting and
-- re-inserting EVERY `effective_memberships` row of the group and of all its
-- sub-groups, read back through a view whose FULL OUTER JOIN kept Postgres
-- from pushing the filter down — so each sync also scanned every membership
-- on the platform. And it fired on columns the view never reads: opening a
-- group page stamps `last_visited_at`. Measured on a 100,000-member group
-- (2026-10-07): ~2 s of rewriting per page visit, and five members opening
-- the group at once failed four of them with "duplicate key ...
-- effective_memberships_pkey" or "deadlock detected" — two whole-group
-- DELETE+INSERTs racing. Two concurrent visits in a 100-member group failed
-- the same way.
--
-- Three changes, none of them to what the table says:
--
--   1. THE VIEW, REWRITTEN AS A UNION ALL. Same rows (checked with EXCEPT
--      ALL both ways against 0010's form, inherited-only, pending, expelled
--      and parent-moderator rows included; test/effective-memberships.test.ts
--      holds the table to it). Each arm's `user_id`/`group_id` is a plain
--      column, so a filter reaches the indexes instead of a full scan.
--      A row (u, g) depends only on u's memberships of g and of g's parent.
--
--   2. A PER-PERSON SYNC. A membership row of (u, g) can move only u's rows,
--      in g and in g's children — so that is all it rewrites. Two people's
--      changes never touch the same rows. One person's simultaneous changes
--      in a parent and its child can still collide on (u, child); the later
--      one then fails on the primary key and rolls back whole, which leaves
--      no stale row. No advisory lock per person: a cascade over a big group
--      (deleting it) would take one per member and exhaust the lock table.
--
--   3. THE TRIGGER FIRES ONLY ON WHAT THE VIEW READS: insert, delete, and
--      `user_id`, `group_id`, `status`, `role`. A visit, a favourite, a
--      dismissed greeting or `notify_on_flags` changes nothing derived.
--
-- `app_sync_effective_memberships(gids)` stays for `groups_sync_effective`
-- (a group created or re-parented), which really does move every row of it.
--
-- EXPAND-SAFE: the application never reads the view or calls these functions.
-- ===========================================================================

CREATE OR REPLACE VIEW effective_memberships_source AS
SELECT m.user_id,
       m.group_id,
       m.status,
       m.role AS direct_role,
       true AS is_direct,
       i.inherited AS is_inherited,
       CASE WHEN i.inherited THEN 'admin'::membership_role ELSE m.role END AS role,
       CASE WHEN i.inherited THEN 'admin'::membership_role
            WHEN m.status = 'active' THEN m.role
            ELSE NULL END AS effective_role,
       (i.inherited OR m.status = 'active') AS is_content_visible
  FROM memberships m
  CROSS JOIN LATERAL (
    SELECT EXISTS (
      SELECT 1
        FROM groups g
        JOIN memberships pm ON pm.group_id = g.parent_id
       WHERE g.id = m.group_id
         AND pm.user_id = m.user_id
         AND pm.status = 'active'
         AND pm.role = 'admin'
    ) AS inherited
  ) i
UNION ALL
-- A parent's admin with no membership row of their own on the sub-group.
SELECT pm.user_id,
       g.id,
       'active'::membership_status,
       NULL::membership_role,
       false,
       true,
       'admin'::membership_role,
       'admin'::membership_role,
       true
  FROM groups g
  JOIN memberships pm ON pm.group_id = g.parent_id
 WHERE pm.status = 'active'
   AND pm.role = 'admin'
   AND NOT EXISTS (
     SELECT 1 FROM memberships m
      WHERE m.user_id = pm.user_id AND m.group_id = g.id
   );--> statement-breakpoint

CREATE OR REPLACE FUNCTION app_sync_effective_memberships_for_users(
  p_user_ids bigint[],
  p_group_ids bigint[]
)
  RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
BEGIN
  DELETE FROM effective_memberships em
   WHERE em.user_id = ANY (p_user_ids)
     AND em.group_id = ANY (p_group_ids);

  INSERT INTO effective_memberships
    (user_id, group_id, status, direct_role, is_direct, is_inherited,
     role, effective_role, is_content_visible)
  SELECT s.user_id, s.group_id, s.status, s.direct_role, s.is_direct,
         s.is_inherited, s.role, s.effective_role, s.is_content_visible
    FROM effective_memberships_source s
   WHERE s.user_id = ANY (p_user_ids)
     AND s.group_id = ANY (p_group_ids);
END
$$;--> statement-breakpoint

-- Only the trigger calls it, as the definer.
REVOKE EXECUTE ON FUNCTION app_sync_effective_memberships_for_users(bigint[], bigint[]) FROM PUBLIC;--> statement-breakpoint

CREATE OR REPLACE FUNCTION memberships_sync_effective() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
DECLARE
  uids bigint[] := ARRAY[]::bigint[];
  gids bigint[] := ARRAY[]::bigint[];
BEGIN
  IF TG_OP <> 'INSERT' THEN
    uids := uids || OLD.user_id;
    gids := gids || OLD.group_id;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    uids := uids || NEW.user_id;
    gids := gids || NEW.group_id;
  END IF;

  SELECT gids || coalesce(array_agg(c.id), ARRAY[]::bigint[])
    INTO gids
    FROM groups c
   WHERE c.parent_id = ANY (gids);

  PERFORM app_sync_effective_memberships_for_users(uids, gids);
  RETURN NULL;
END
$$;--> statement-breakpoint

DROP TRIGGER IF EXISTS memberships_sync_effective_trg ON memberships;--> statement-breakpoint
CREATE TRIGGER memberships_sync_effective_trg
  AFTER INSERT OR DELETE OR UPDATE OF user_id, group_id, status, role ON memberships
  FOR EACH ROW EXECUTE FUNCTION memberships_sync_effective();
