-- ===========================================================================
-- THE GROUP TREE, THREE LEVELS DEEP, AND WHO A SUB-GROUP IS FOR
-- OSO-1452 (audience, D1/D4/D5/D8/D9), OSO-1375 (depth 3, D2/D6),
-- OSO-1361 (detach / attach, D13). Spec: theta-internal/plans/superpowers/specs/
-- 2026-11-06-subgroups.md; plan section 1.
-- ===========================================================================
--
-- What this migration changes, in order:
--
--   1. Tree helpers: ancestors, descendants, depth, subtree height, and the
--      one cap (`app_max_group_depth()`, 3; TS `MAX_GROUP_DEPTH` agrees).
--   2. `groups_enforce_depth()`: a tree of at most 3 levels with no cycles,
--      and NO privacy rule any more (D7: a sub-group may be more open than its
--      parent). Its refusals carry constraint names the app maps to 422.
--   3. `groups.audience` (D1): `open` or `members_only`. DEFAULT 'open', so a
--      pod still on the previous build writes what it always wrote; the API
--      defaults new sub-groups to members_only. Meaningless on a top-level
--      group: every rule reads `parent_id IS NULL OR audience = 'open'`.
--   4. `effective_memberships` from EVERY ancestor's admin (D6), not just the
--      parent's. Same nine columns; at depth 2 the same rows.
--   5. The members-only guard (D9 backstop) and the cascade (D8), both in the
--      database so no path that ends a parent membership can forget them.
--   6. `app_move_group()` (D13), the preview helpers (P7), the stats scope
--      over the whole subtree (D14) and the DM-report keys.
--
-- EXPAND-SAFE. No column is dropped or renamed, no function changes its
-- RETURNS shape, and no running code selects `groups.*`. Every sub-group is
-- `open` until 0137 runs, and with every sub-group open the new rules answer
-- exactly as the old ones did.
-- ===========================================================================

-- --- 1. The tree ------------------------------------------------------------

CREATE OR REPLACE FUNCTION app_max_group_depth() RETURNS int
  LANGUAGE sql IMMUTABLE PARALLEL SAFE
AS $$ SELECT 3 $$;--> statement-breakpoint

COMMENT ON FUNCTION app_max_group_depth() IS
  'OSO-1375: how many levels a group tree may have. TS MAX_GROUP_DEPTH (src/modules/groups/tree.ts) is the same number; test/subgroups-tree.test.ts pins that they agree.';--> statement-breakpoint

-- Proper ancestors, nearest first (distance 1 = the parent). Soft-deleted
-- groups are walked too: effective_memberships never read deleted_at (0010),
-- and a caller that LISTS filters deleted_at itself. The distance bound is a
-- seatbelt against corrupt data, not the cap.
-- ROWS 2: a tree is three deep, so a planner that assumes the default 1,000
-- rows from the walk picks a hash join over every membership instead of an
-- index probe per ancestor.
CREATE OR REPLACE FUNCTION app_group_ancestors(p_group_id bigint)
  RETURNS TABLE (group_id bigint, distance int)
  LANGUAGE sql STABLE SECURITY DEFINER PARALLEL SAFE ROWS 2
  SET search_path = public, pg_temp
AS $$
  WITH RECURSIVE up(id, distance) AS (
    SELECT g.parent_id, 1 FROM groups g
     WHERE g.id = p_group_id AND g.parent_id IS NOT NULL
    UNION ALL
    SELECT g.parent_id, up.distance + 1
      FROM up JOIN groups g ON g.id = up.id
     WHERE g.parent_id IS NOT NULL AND up.distance < 16
  )
  SELECT id, distance FROM up
$$;--> statement-breakpoint

-- Proper descendants, distance 1 = children. Same seatbelt.
CREATE OR REPLACE FUNCTION app_group_descendants(p_group_id bigint)
  RETURNS TABLE (group_id bigint, distance int)
  LANGUAGE sql STABLE SECURITY DEFINER PARALLEL SAFE ROWS 10
  SET search_path = public, pg_temp
AS $$
  WITH RECURSIVE down(id, distance) AS (
    SELECT g.id, 1 FROM groups g WHERE g.parent_id = p_group_id
    UNION ALL
    SELECT g.id, down.distance + 1
      FROM down JOIN groups g ON g.parent_id = down.id
     WHERE down.distance < 16
  )
  SELECT id, distance FROM down
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION app_group_depth(p_group_id bigint) RETURNS int
  LANGUAGE sql STABLE SECURITY DEFINER PARALLEL SAFE
  SET search_path = public, pg_temp
AS $$
  SELECT 1 + (SELECT count(*)::int FROM app_group_ancestors(p_group_id))
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION app_group_subtree_height(p_group_id bigint) RETURNS int
  LANGUAGE sql STABLE SECURITY DEFINER PARALLEL SAFE
  SET search_path = public, pg_temp
AS $$
  SELECT coalesce(max(d.distance), 0)::int FROM app_group_descendants(p_group_id) d
$$;--> statement-breakpoint

-- They reveal only `parent_id` links of groups whose id the caller already
-- holds. The application never hands their output out unfiltered: names on
-- the wire go through the LISTED rule (src/data/groups.ts#ancestorsExpr).
GRANT EXECUTE ON FUNCTION app_max_group_depth() TO theta_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_group_ancestors(bigint) TO theta_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_group_descendants(bigint) TO theta_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_group_depth(bigint) TO theta_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_group_subtree_height(bigint) TO theta_app;--> statement-breakpoint

-- --- 2. The depth trigger (D2, D7) ------------------------------------------
--
-- 0001's version refused a parent with a parent, a parent for a group with
-- children, and a sub-group less restrictive than its parent, all as a bare
-- 23514 that the app did not map (a 500). Now: at most app_max_group_depth()
-- levels for the whole moved subtree, no cycles, and no privacy rule (D7).
-- The refusals NAME a constraint, which src/http/problems.ts maps to 422.
CREATE OR REPLACE FUNCTION groups_enforce_depth() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = public, pg_temp
AS $$
DECLARE
  v_height int := 0;
BEGIN
  IF NEW.parent_id IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND NEW.parent_id IS NOT DISTINCT FROM OLD.parent_id THEN
    RETURN NEW;
  END IF;
  -- Serialise tree changes: two concurrent moves (A under B, B under A) would
  -- each pass the check alone. Tree changes are rare; one transaction-scoped
  -- lock is the whole cost. Each statement below takes its own snapshot,
  -- after the lock is granted.
  PERFORM pg_advisory_xact_lock(hashtext('theta.groups_tree'));
  IF NEW.parent_id = NEW.id OR EXISTS (
       SELECT 1 FROM app_group_ancestors(NEW.parent_id) a WHERE a.group_id = NEW.id) THEN
    RAISE EXCEPTION 'group % cannot be placed under its own sub-group %', NEW.id, NEW.parent_id
      USING ERRCODE = 'check_violation', CONSTRAINT = 'groups_no_cycle';
  END IF;
  IF TG_OP = 'UPDATE' THEN v_height := app_group_subtree_height(NEW.id); END IF;
  IF app_group_depth(NEW.parent_id) + 1 + v_height > app_max_group_depth() THEN
    RAISE EXCEPTION 'group % under % would be deeper than % levels', NEW.id, NEW.parent_id, app_max_group_depth()
      USING ERRCODE = 'check_violation', CONSTRAINT = 'groups_max_depth';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint

-- Re-created WITHOUT `privacy_level` in the column list: the privacy arm is
-- gone, so a privacy change no longer needs the trigger at all.
DROP TRIGGER IF EXISTS groups_enforce_depth_trg ON groups;--> statement-breakpoint
CREATE TRIGGER groups_enforce_depth_trg
  BEFORE INSERT OR UPDATE OF parent_id ON groups
  FOR EACH ROW EXECUTE FUNCTION groups_enforce_depth();--> statement-breakpoint

-- --- 3. Who a sub-group is for (D1) -----------------------------------------

ALTER TABLE groups ADD COLUMN IF NOT EXISTS audience text NOT NULL DEFAULT 'open';--> statement-breakpoint
ALTER TABLE groups ADD CONSTRAINT groups_audience_valid
  CHECK (audience IN ('open', 'members_only'));--> statement-breakpoint
COMMENT ON COLUMN groups.audience IS
  'D1 (OSO-1452): who a SUB-group is for. members_only = only the direct parent''s effective members may find, read or join it. Ignored when parent_id IS NULL. Default open so a pod on the previous build writes what it always wrote; the API defaults new sub-groups to members_only.';--> statement-breakpoint

-- --- 4. effective_memberships from every ancestor (D6) ---------------------
--
-- Same column names, types and order as 0084's (Postgres refuses anything
-- else for CREATE OR REPLACE VIEW). What changes is which rows exist: an
-- active admin of ANY proper ancestor produces the inherited row, where it
-- used to be the parent only. At depth 2 the row set is identical.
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
  -- OFFSET 0: evaluated once per row, not once per column that reads it
  -- (unfenced, the planner inlined it into all four CASE columns).
  CROSS JOIN LATERAL (
    SELECT EXISTS (
      SELECT 1
        FROM app_group_ancestors(m.group_id) a
        JOIN memberships pm ON pm.group_id = a.group_id
       WHERE pm.user_id = m.user_id
         AND pm.status = 'active'
         AND pm.role = 'admin'
    ) AS inherited
    OFFSET 0
  ) i
UNION ALL
-- An ancestor's admin with no membership row of their own. Driven from the
-- TARGET group, as 0084's arm 2 is, so the sync's `group_id = ANY(gids)`
-- reaches `groups_pkey` and the recursive definer runs once per synced group,
-- never once per admin row on the platform: the ancestors' admins are found
-- INSIDE a per-group subquery, fenced with OFFSET 0 so the planner cannot
-- flatten it into a join that calls the walk per admin row (measured: 351
-- calls for one synced group on a 10,000-membership corpus, before the fence).
-- DISTINCT: an admin of both the root and the middle group would otherwise
-- produce (u, grandchild) twice and break the primary key; every output
-- column is a DISTINCT key, so outer quals still push down through it.
SELECT DISTINCT
       x.user_id,
       g.id,
       'active'::membership_status,
       NULL::membership_role,
       false,
       true,
       'admin'::membership_role,
       'admin'::membership_role,
       true
  FROM groups g
  CROSS JOIN LATERAL (
    SELECT pm.user_id
      FROM app_group_ancestors(g.id) a
      JOIN memberships pm ON pm.group_id = a.group_id
     WHERE pm.status = 'active'
       AND pm.role = 'admin'
    OFFSET 0
  ) x
 WHERE NOT EXISTS (
     SELECT 1 FROM memberships m
      WHERE m.user_id = x.user_id AND m.group_id = g.id
   );--> statement-breakpoint

-- --- 5a. The members-only cascade (D8) --------------------------------------
--
-- An "outsider row" is a row in a members-only sub-group in p_group_ids, of a
-- non-bot user (one of p_user_ids, when given) who is not an effective member
-- of that group's parent. The leave convention applies (modules/groups/
-- leave.ts): a row with a suspension in force becomes `banned` until it would
-- have ended, with `suspended_until` kept, so leaving the parent cannot cut a
-- sub-group suspension short; active, pending and invited rows are deleted;
-- banned and expelled rows stay. No notifications (D15).
--
-- Recursion over depth 3 is the trigger re-firing on its own writes: each
-- UPDATE/DELETE below fires memberships_sync_effective for that row, which
-- syncs the person's rows below it and sweeps the next level.
CREATE OR REPLACE FUNCTION app_enforce_members_only(p_user_ids bigint[], p_group_ids bigint[])
  RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
BEGIN
  IF p_group_ids IS NULL OR cardinality(p_group_ids) = 0 THEN RETURN; END IF;

  UPDATE memberships m
     SET status = 'banned',
         role = 'member',
         banned_until = m.suspended_until,
         ban_reason = m.suspension_reason
    FROM groups g
   WHERE g.id = m.group_id
     AND g.id = ANY (p_group_ids)
     AND g.parent_id IS NOT NULL
     AND g.audience = 'members_only'
     AND (p_user_ids IS NULL OR m.user_id = ANY (p_user_ids))
     AND m.status = 'active'
     AND m.suspended_until > now()
     AND NOT EXISTS (SELECT 1 FROM users u WHERE u.id = m.user_id AND u.is_bot)
     AND NOT EXISTS (
       SELECT 1 FROM effective_memberships pem
        WHERE pem.group_id = g.parent_id
          AND pem.user_id = m.user_id
          AND pem.is_content_visible);

  DELETE FROM memberships m
   USING groups g
   WHERE g.id = m.group_id
     AND g.id = ANY (p_group_ids)
     AND g.parent_id IS NOT NULL
     AND g.audience = 'members_only'
     AND (p_user_ids IS NULL OR m.user_id = ANY (p_user_ids))
     AND m.status IN ('active', 'pending', 'invited')
     AND NOT EXISTS (SELECT 1 FROM users u WHERE u.id = m.user_id AND u.is_bot)
     AND NOT EXISTS (
       SELECT 1 FROM effective_memberships pem
        WHERE pem.group_id = g.parent_id
          AND pem.user_id = m.user_id
          AND pem.is_content_visible);
END
$$;--> statement-breakpoint

-- Only the sync triggers call it, as the definer.
REVOKE EXECUTE ON FUNCTION app_enforce_members_only(bigint[], bigint[]) FROM PUBLIC;--> statement-breakpoint

-- --- 5b. Keeping both exact -------------------------------------------------
--
-- A membership change moves the person's answer in its own group and in every
-- DESCENDANT of it (was: children). Then the person's rows in the members-only
-- groups below may have lost the parent membership they stand on, so those
-- are swept. The enforcement is called from inside these functions, after the
-- sync, so it never depends on trigger firing order.
CREATE OR REPLACE FUNCTION memberships_sync_effective() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
DECLARE
  uids bigint[] := ARRAY[]::bigint[];
  gids bigint[] := ARRAY[]::bigint[];
  below bigint[];
BEGIN
  IF TG_OP <> 'INSERT' THEN
    uids := uids || OLD.user_id;
    gids := gids || OLD.group_id;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    uids := uids || NEW.user_id;
    gids := gids || NEW.group_id;
  END IF;

  SELECT coalesce(array_agg(DISTINCT d.group_id), ARRAY[]::bigint[])
    INTO below
    FROM unnest(gids) AS c(id)
    CROSS JOIN LATERAL app_group_descendants(c.id) d;

  PERFORM app_sync_effective_memberships_for_users(uids, gids || below);
  PERFORM app_enforce_members_only(uids, below);
  RETURN NULL;
END
$$;--> statement-breakpoint

-- A group created, re-parented (D13) or switched to members-only (D5): its
-- whole SUBTREE moves (was: the group only, which is wrong once the moved
-- group has children). Admins of the old ancestors lose it, admins of the new
-- ones gain it, and every members-only group in it is swept.
CREATE OR REPLACE FUNCTION groups_sync_effective() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
DECLARE
  subtree bigint[];
BEGIN
  SELECT ARRAY[NEW.id] || coalesce(array_agg(d.group_id), ARRAY[]::bigint[])
    INTO subtree
    FROM app_group_descendants(NEW.id) d;

  IF TG_OP = 'INSERT' OR NEW.parent_id IS DISTINCT FROM OLD.parent_id THEN
    PERFORM app_sync_effective_memberships(subtree);
  END IF;
  PERFORM app_enforce_members_only(NULL, subtree);
  RETURN NULL;
END
$$;--> statement-breakpoint

DROP TRIGGER IF EXISTS groups_sync_effective_trg ON groups;--> statement-breakpoint
CREATE TRIGGER groups_sync_effective_trg
  AFTER INSERT OR UPDATE OF parent_id, audience ON groups
  FOR EACH ROW EXECUTE FUNCTION groups_sync_effective();--> statement-breakpoint

-- --- 5c. The members-only guard (D9 backstop) ------------------------------
--
-- A non-bot user may hold an active, pending or invited row in a
-- members-only sub-group only while they are an effective member of its
-- parent (P3). It only refuses: the routes check first and answer
-- `403 parentMembershipRequired` themselves; this is what maps to the same
-- answer when one of them forgot (src/http/problems.ts).
CREATE OR REPLACE FUNCTION memberships_enforce_parent() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.status NOT IN ('active', 'pending', 'invited') THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND NEW.status = OLD.status
     AND NEW.group_id = OLD.group_id AND NEW.user_id = OLD.user_id THEN
    RETURN NEW;
  END IF;
  IF EXISTS (SELECT 1 FROM groups g
              WHERE g.id = NEW.group_id
                AND g.parent_id IS NOT NULL
                AND g.audience = 'members_only')
     AND NOT EXISTS (SELECT 1 FROM users u WHERE u.id = NEW.user_id AND u.is_bot)
     AND NOT EXISTS (SELECT 1 FROM groups g
                       JOIN effective_memberships pem
                         ON pem.group_id = g.parent_id
                        AND pem.user_id = NEW.user_id
                        AND pem.is_content_visible
                      WHERE g.id = NEW.group_id) THEN
    RAISE EXCEPTION 'user % is not a member of the parent of group %', NEW.user_id, NEW.group_id
      USING ERRCODE = 'check_violation', CONSTRAINT = 'memberships_parent_required';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint

DROP TRIGGER IF EXISTS memberships_enforce_parent_trg ON memberships;--> statement-breakpoint
CREATE TRIGGER memberships_enforce_parent_trg
  BEFORE INSERT OR UPDATE OF status, group_id, user_id ON memberships
  FOR EACH ROW EXECUTE FUNCTION memberships_enforce_parent();--> statement-breakpoint

-- --- 6a. The move (D13) -----------------------------------------------------
--
-- One SECURITY DEFINER function because staff must be able to move a group
-- they do not administer, and `groups_update` (app_is_group_admin) would
-- refuse them. The authority rule is stated here, once:
--   attach X under Y: staff, or an effective admin of BOTH X and Y;
--   detach X:         staff, or an effective admin of X (ancestors' admins count).
-- The depth trigger refuses groups_max_depth / groups_no_cycle; the groups
-- sync trigger re-syncs and sweeps the whole moved subtree.
CREATE OR REPLACE FUNCTION app_move_group(p_group_id bigint, p_parent_id bigint, p_privacy privacy_level)
  RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
DECLARE
  v_privacy privacy_level;
  v_clean boolean;
BEGIN
  IF NOT (app_is_staff()
          OR (app_is_group_admin(p_group_id)
              AND (p_parent_id IS NULL OR app_is_group_admin(p_parent_id)))) THEN
    RAISE EXCEPTION 'not allowed to move group %', p_group_id USING ERRCODE = '42501';
  END IF;
  -- Backstop for the route's own check: never attach under a deleted group.
  IF p_parent_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM groups WHERE id = p_parent_id AND deleted_at IS NULL) THEN
    RAISE EXCEPTION 'group % is not live', p_parent_id
      USING ERRCODE = 'check_violation', CONSTRAINT = 'groups_parent_live';
  END IF;

  SELECT coalesce(p_privacy, g.privacy_level) INTO v_privacy
    FROM groups g WHERE g.id = p_group_id AND g.deleted_at IS NULL;
  IF NOT FOUND THEN RETURN; END IF;

  IF p_parent_id IS NULL THEN
    v_clean := false;
  ELSE
    -- D13 mirrors D5 (P6): clean = no non-bot active, pending or invited row
    -- of somebody who is not an effective member of the NEW parent, and no
    -- open email invitation to one (an address with no account included:
    -- its signup would hit the members-only guard), as 0137's (a) and (c).
    v_clean := NOT EXISTS (
      SELECT 1 FROM memberships m
        JOIN users u ON u.id = m.user_id
       WHERE m.group_id = p_group_id
         AND m.status IN ('active', 'pending', 'invited')
         AND NOT u.is_bot
         AND NOT EXISTS (
           SELECT 1 FROM effective_memberships pem
            WHERE pem.group_id = p_parent_id
              AND pem.user_id = m.user_id
              AND pem.is_content_visible))
      AND NOT EXISTS (
      SELECT 1 FROM invites i
       WHERE i.group_id = p_group_id
         AND i.accepted_at IS NULL
         AND i.declined_at IS NULL
         AND NOT EXISTS (
           SELECT 1 FROM effective_memberships pem
            WHERE pem.group_id = p_parent_id
              AND pem.user_id = i.user_id
              AND pem.is_content_visible));
  END IF;

  UPDATE groups
     SET parent_id = p_parent_id,
         audience = CASE WHEN v_clean THEN 'members_only' ELSE 'open' END,
         privacy_level = v_privacy,
         -- As PATCH does: a non-public group always requires approval, and
         -- never federates (CHECK groups_activity_pub_public_only would
         -- otherwise raise on a non-public result).
         requires_approval = CASE WHEN v_privacy <> 'public_group' THEN true ELSE requires_approval END,
         activity_pub_enabled = CASE WHEN v_privacy <> 'public_group' THEN false ELSE activity_pub_enabled END,
         updated_at = now()
   WHERE id = p_group_id AND deleted_at IS NULL;
END
$$;--> statement-breakpoint

REVOKE ALL ON FUNCTION app_move_group(bigint, bigint, privacy_level) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_move_group(bigint, bigint, privacy_level) TO theta_app;--> statement-breakpoint

-- --- 6b. Whose rows the previews count -------------------------------------
--
-- A person's rows in a group and all its descendants. Nothing unless the
-- person is the caller, or the caller moderates the group (an ancestor's
-- admin counts, D6): a parent moderator cannot read a Privat members-only
-- child's `memberships` under RLS, and the removal preview must not
-- under-report to them. The route then names only groups the caller may list.
CREATE OR REPLACE FUNCTION app_member_rows_in_subtree(p_user_id bigint, p_group_id bigint)
  RETURNS TABLE (group_id bigint, status membership_status)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
  SELECT m.group_id, m.status
    FROM memberships m
   WHERE m.user_id = p_user_id
     AND (m.group_id = p_group_id
          OR m.group_id IN (SELECT d.group_id FROM app_group_descendants(p_group_id) d))
     AND (p_user_id = app_current_user_id() OR app_is_group_moderator(p_group_id))
$$;--> statement-breakpoint

REVOKE ALL ON FUNCTION app_member_rows_in_subtree(bigint, bigint) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_member_rows_in_subtree(bigint, bigint) TO theta_app;--> statement-breakpoint

-- --- 6c. The two dry runs that cannot read with the actor's eyes (P7) -----
--
-- The audience switch and the move may remove the ACTING person's own access
-- (an admin who is not a parent member; an ancestor's admin detaching), and
-- then a read under their RLS afterwards would see nothing and report every
-- row as removed. So each runs the REAL write inside a plpgsql block (its own
-- subtransaction), reads which rows went away as the definer, and undoes the
-- block by raising a private SQLSTATE it catches itself. One rule, the
-- triggers', with no second copy of the cascade. Authority is checked before
-- anything is written: the switch needs an effective admin of the group, the
-- move is app_move_group's own check (its 42501 / 23514 propagate).

CREATE OR REPLACE FUNCTION app_preview_audience_flip(p_group_id bigint)
  RETURNS TABLE (user_id bigint, group_id bigint, status membership_status)
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
DECLARE
  v_before jsonb;
  v_after jsonb;
BEGIN
  IF NOT app_is_group_admin(p_group_id) THEN
    RAISE EXCEPTION 'not allowed to preview group %', p_group_id USING ERRCODE = '42501';
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'u', m.user_id, 'g', m.group_id, 's', m.status)), '[]')
    INTO v_before
    FROM memberships m
   WHERE (m.group_id = p_group_id OR m.group_id IN (SELECT d.group_id FROM app_group_descendants(p_group_id) d))
     AND m.status IN ('active', 'pending', 'invited');
  BEGIN
    UPDATE groups SET audience = 'members_only' WHERE id = p_group_id AND parent_id IS NOT NULL;
    SELECT coalesce(jsonb_agg(m.id), '[]')
      INTO v_after
      FROM memberships m
     WHERE (m.group_id = p_group_id OR m.group_id IN (SELECT d.group_id FROM app_group_descendants(p_group_id) d))
       AND m.status IN ('active', 'pending', 'invited');
    RAISE EXCEPTION 'dry run' USING ERRCODE = 'TH001';
  EXCEPTION WHEN SQLSTATE 'TH001' THEN
    NULL;
  END;
  RETURN QUERY
    SELECT (b->>'u')::bigint, (b->>'g')::bigint, (b->>'s')::membership_status
      FROM jsonb_array_elements(v_before) b
     WHERE NOT v_after @> jsonb_build_array((b->>'id')::bigint);
END
$$;--> statement-breakpoint

REVOKE ALL ON FUNCTION app_preview_audience_flip(bigint) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_preview_audience_flip(bigint) TO theta_app;--> statement-breakpoint

-- `audience` is what the group becomes (NULL after a detach); the rows are
-- the active, pending and invited rows anywhere in the moved subtree that the
-- move removes (none of them names a group: the route returns a count).
CREATE OR REPLACE FUNCTION app_preview_move_group(p_group_id bigint, p_parent_id bigint, p_privacy privacy_level)
  RETURNS TABLE (audience text, user_id bigint, group_id bigint, status membership_status)
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
DECLARE
  v_before jsonb;
  v_after jsonb;
  v_audience text;
BEGIN
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'u', m.user_id, 'g', m.group_id, 's', m.status)), '[]')
    INTO v_before
    FROM memberships m
   WHERE (m.group_id = p_group_id OR m.group_id IN (SELECT d.group_id FROM app_group_descendants(p_group_id) d))
     AND m.status IN ('active', 'pending', 'invited');
  BEGIN
    PERFORM app_move_group(p_group_id, p_parent_id, p_privacy);
    SELECT CASE WHEN g.parent_id IS NULL THEN NULL ELSE g.audience END
      INTO v_audience
      FROM groups g WHERE g.id = p_group_id;
    SELECT coalesce(jsonb_agg(m.id), '[]')
      INTO v_after
      FROM memberships m
     WHERE (m.group_id = p_group_id OR m.group_id IN (SELECT d.group_id FROM app_group_descendants(p_group_id) d))
       AND m.status IN ('active', 'pending', 'invited');
    RAISE EXCEPTION 'dry run' USING ERRCODE = 'TH001';
  EXCEPTION WHEN SQLSTATE 'TH001' THEN
    NULL;
  END;
  RETURN QUERY SELECT v_audience, NULL::bigint, NULL::bigint, NULL::membership_status;
  RETURN QUERY
    SELECT v_audience, (b->>'u')::bigint, (b->>'g')::bigint, (b->>'s')::membership_status
      FROM jsonb_array_elements(v_before) b
     WHERE NOT v_after @> jsonb_build_array((b->>'id')::bigint);
END
$$;--> statement-breakpoint

REVOKE ALL ON FUNCTION app_preview_move_group(bigint, bigint, privacy_level) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_preview_move_group(bigint, bigint, privacy_level) TO theta_app;--> statement-breakpoint

-- --- 6d. Stats over the whole subtree (D14) --------------------------------
--
-- Same signature and RETURNS bigint[]. A TOP-LEVEL group with live
-- descendants is replaced by every live descendant at any depth (was: its
-- children). Anything else is itself: a depth-2 group is not a stats parent.
CREATE OR REPLACE FUNCTION app_group_stat_scope(p_group_id bigint) RETURNS bigint[]
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN (SELECT g.parent_id FROM groups g WHERE g.id = p_group_id) IS NULL
     AND EXISTS (SELECT 1 FROM app_group_descendants(p_group_id) d
                   JOIN groups c ON c.id = d.group_id
                  WHERE c.deleted_at IS NULL)
    THEN (SELECT array_agg(c.id ORDER BY c.id)
            FROM app_group_descendants(p_group_id) d
            JOIN groups c ON c.id = d.group_id
           WHERE c.deleted_at IS NULL)
    ELSE ARRAY[p_group_id]
  END
$$;--> statement-breakpoint

-- --- 6e. DM-report keys: one effective-role arm (D6) -----------------------
-- RETURNS TABLE unchanged. "Own admin/moderator, or the parent's admin"
-- becomes the effective role, which carries every ancestor's admin.
CREATE OR REPLACE FUNCTION app_dm_report_keys(p_report_ids bigint[])
RETURNS TABLE (report_id bigint, conversation_id bigint, dek_wrapped text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT r.id, r.conversation_id, c.dek_wrapped
    FROM dm_reports r
    JOIN conversations c ON c.id = r.conversation_id
   WHERE r.id = ANY (p_report_ids)
     AND c.dek_wrapped IS NOT NULL
     AND app_current_user_id() IS NOT NULL
     AND r.reported_user_id <> app_current_user_id()
     AND (
       app_is_staff()
       OR EXISTS (
         SELECT 1 FROM groups g
           JOIN effective_memberships em
             ON em.group_id = g.id
            AND em.user_id = app_current_user_id()
            AND em.effective_role IN ('admin', 'moderator')
          WHERE g.id = r.group_id
            AND g.deleted_at IS NULL)
     )
$$;--> statement-breakpoint

-- --- 7. Rebuild, so the table is exactly the new view ---------------------
SELECT app_rebuild_effective_memberships();
