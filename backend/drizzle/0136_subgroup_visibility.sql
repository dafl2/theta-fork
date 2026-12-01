-- ===========================================================================
-- MEMBERS-ONLY SUB-GROUPS IN EVERY READ RULE (OSO-1452, D4, plan 1.9)
-- ===========================================================================
--
-- In a members-only sub-group, "everyone" means "the direct parent's
-- effective members": Offentlig is readable and joinable by them, Privat is
-- findable by them, Skjult by invite or link only. Outsiders never see it.
--
-- ONE PREDICATE, the AUDIENCE ARM. For a group `g`:
--
--   (g.parent_id IS NULL OR g.audience = 'open'
--    OR app_user_in_group(g.parent_id, <viewer>))
--
-- The two column tests answer every top-level and open row; the definer call
-- (~25 us, 0006) is reached only for a members-only row. Written as an inline
-- subquery instead, it was planned on every call of every helper below and
-- slowed the media ACL suite by a third without ever being executed.
--
-- ANDed onto every PUBLIC arm (`privacy_level = 'public_group'`) and every
-- NOT-SECRET arm (`privacy_level <> 'secret_group'`). The effective-membership
-- arms are untouched: an effective member of the group is a parent member
-- (the guard in 0135) or an ancestor's admin (D6).
--
-- Public posts and public events never apply in a members-only sub-group
-- (P9): `app_is_public_post` and `app_event_is_public` need a hosting group
-- that is top-level or open.
--
-- `groups_select` is narrowed to the SHELL rule (P10), the SQL twin of TS
-- `groupExists`: since 0080 the code treats "RLS admits the row" as "the shell
-- is visible", and hand-written reads of `groups` rely on it.
--
-- Same signatures, same RETURNS shapes. Every sub-group is `open` until 0137,
-- so until then nothing here changes an answer.
-- ===========================================================================

-- The audience arm for the TS predicates (src/db/visibility.ts#audienceAdmits),
-- which name their viewer explicitly (a job may ask on behalf of somebody
-- else) and call this only for a members-only row: one function node instead
-- of a planned subquery in every public arm of every predicate.
CREATE OR REPLACE FUNCTION app_user_in_group(p_group_id bigint, p_user_id bigint) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER PARALLEL SAFE
  SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (SELECT 1 FROM effective_memberships em
                  WHERE em.group_id = p_group_id AND em.user_id = p_user_id AND em.is_content_visible)
$$;--> statement-breakpoint

REVOKE ALL ON FUNCTION app_user_in_group(bigint, bigint) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_user_in_group(bigint, bigint) TO theta_app;--> statement-breakpoint

CREATE OR REPLACE FUNCTION app_can_see_group_content(p_group_id bigint) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER PARALLEL SAFE
  SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
           SELECT 1 FROM groups g
            WHERE g.id = p_group_id
              AND g.deleted_at IS NULL
              AND g.privacy_level = 'public_group'
              AND (g.parent_id IS NULL OR g.audience = 'open'
                   OR app_user_in_group(g.parent_id, nullif(current_setting('app.user_id', true), '')::bigint))
         )
      OR EXISTS (
           SELECT 1 FROM effective_memberships em
            WHERE em.group_id = p_group_id
              AND em.user_id  = nullif(current_setting('app.user_id', true), '')::bigint
              AND em.is_content_visible
         )
$$;--> statement-breakpoint

/* 0010's version, with the audience arm on the public arm and the chip arm
   over every DESCENDANT (the viewer of a grandchild sees the root's admin
   rows that make its inherited admins legible). test/rls-coverage.test.ts
   still pins it against the composed helpers. */
CREATE OR REPLACE FUNCTION app_can_see_memberships(p_group_id bigint) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER PARALLEL SAFE
  SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN EXISTS (
      SELECT 1 FROM groups g
       WHERE g.id = p_group_id
         AND g.deleted_at IS NULL
         AND g.privacy_level = 'public_group'
         AND (g.parent_id IS NULL OR g.audience = 'open'
              OR app_user_in_group(g.parent_id, nullif(current_setting('app.user_id', true), '')::bigint))
    ) THEN true

    WHEN nullif(current_setting('app.user_id', true), '') IS NULL THEN false

    -- The viewer's own effective membership: active, or inherited admin.
    WHEN EXISTS (
      SELECT 1 FROM effective_memberships em
       WHERE em.group_id = p_group_id
         AND em.user_id  = nullif(current_setting('app.user_id', true), '')::bigint
         AND em.is_content_visible
    ) THEN true

    -- Platform staff. Mirrors app_is_staff().
    WHEN EXISTS (
      SELECT 1 FROM users u
       WHERE u.id = nullif(current_setting('app.user_id', true), '')::bigint
         AND (u.admin OR u.moderator)
         AND u.deleted_at IS NULL
    ) THEN true

    -- The inherited-admin chip: the viewer can see a group BELOW this one.
    -- Children first, by the parent_id index, so a group with none (most)
    -- costs one probe and never starts the walk.
    ELSE EXISTS (
      SELECT 1 FROM groups c
       WHERE c.parent_id = p_group_id
         AND c.deleted_at IS NULL
         AND (app_can_see_group_content(c.id)
              OR EXISTS (SELECT 1 FROM app_group_descendants(c.id) d
                           JOIN groups gc ON gc.id = d.group_id
                          WHERE gc.deleted_at IS NULL
                            AND app_can_see_group_content(gc.id)))
    )
  END
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION app_event_is_public(p_event_id bigint) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER PARALLEL SAFE
  SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM events e
     WHERE e.id = p_event_id
       AND e.is_public
       AND NOT e.is_private
       AND EXISTS (
         SELECT 1 FROM event_groups eg
           JOIN groups g ON g.id = eg.group_id
          WHERE eg.event_id = e.id
            AND g.deleted_at IS NULL
            AND g.allow_public_posts
            AND (g.parent_id IS NULL OR g.audience = 'open')
       )
  )
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION app_is_public_post(p_post_id bigint) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER PARALLEL SAFE
  SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM posts p
      JOIN groups g ON g.id = p.group_id
     WHERE p.id = p_post_id
       AND p.is_public
       AND p.parent_id IS NULL
       AND p.container_type = 'group'
       AND p.deleted_at IS NULL
       AND g.deleted_at IS NULL
       AND g.allow_public_posts
       AND (g.parent_id IS NULL OR g.audience = 'open')
  )
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION app_event_visible(p_event_id bigint, p_is_private boolean)
  RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER PARALLEL SAFE
  SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN p_is_private THEN
      nullif(current_setting('app.user_id', true), '') IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM event_groups eg
        JOIN effective_memberships em
          ON em.group_id = eg.group_id
         AND em.user_id  = nullif(current_setting('app.user_id', true), '')::bigint
         AND em.is_content_visible
        WHERE eg.event_id = p_event_id
      )
    ELSE EXISTS (
      SELECT 1 FROM event_groups eg
      WHERE eg.event_id = p_event_id
        AND (
          EXISTS (SELECT 1 FROM groups g
                  WHERE g.id = eg.group_id
                    AND g.deleted_at IS NULL
                    AND g.privacy_level = 'public_group'
                    AND (g.parent_id IS NULL OR g.audience = 'open'
                         OR app_user_in_group(g.parent_id, nullif(current_setting('app.user_id', true), '')::bigint)))
          OR EXISTS (SELECT 1 FROM effective_memberships em
                     WHERE em.group_id = eg.group_id
                       AND em.user_id = nullif(current_setting('app.user_id', true), '')::bigint
                       AND em.is_content_visible)
        )
    )
    OR app_event_is_public(p_event_id)
  END
  OR app_viewer_is_invited(p_event_id)
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION app_can_see_event(p_event_id bigint) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER PARALLEL SAFE
  SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM events e
    WHERE e.id = p_event_id
      AND (
        e.author_id = nullif(current_setting('app.user_id', true), '')::bigint
        OR app_viewer_is_invited(e.id)
        OR CASE
             WHEN e.is_private THEN
               nullif(current_setting('app.user_id', true), '') IS NOT NULL
               AND EXISTS (
                 SELECT 1 FROM event_groups eg
                 JOIN effective_memberships em
                   ON em.group_id = eg.group_id
                  AND em.user_id  = nullif(current_setting('app.user_id', true), '')::bigint
                  AND em.is_content_visible
                 WHERE eg.event_id = e.id
               )
             ELSE EXISTS (
               SELECT 1 FROM event_groups eg
               WHERE eg.event_id = e.id
                 AND (
                   EXISTS (SELECT 1 FROM groups g
                           WHERE g.id = eg.group_id
                             AND g.deleted_at IS NULL
                             AND g.privacy_level = 'public_group'
                             AND (g.parent_id IS NULL OR g.audience = 'open'
                                  OR app_user_in_group(g.parent_id, nullif(current_setting('app.user_id', true), '')::bigint)))
                   OR EXISTS (SELECT 1 FROM effective_memberships em
                              WHERE em.group_id = eg.group_id
                                AND em.user_id = nullif(current_setting('app.user_id', true), '')::bigint
                                AND em.is_content_visible)
                 )
             )
             OR (
               app_event_is_public(e.id)
               AND EXISTS (
                 SELECT 1 FROM event_rsvps r
                  WHERE r.event_id = e.id
                    AND r.user_id = nullif(current_setting('app.user_id', true), '')::bigint
                    AND r.status IN ('going', 'interested')
               )
             )
           END
      )
  )
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION app_event_host_groups(p_event_id bigint)
RETURNS TABLE (group_id bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT g.id
  FROM events e
  JOIN event_groups eg ON eg.event_id = e.id
  JOIN groups g ON g.id = eg.group_id
  WHERE e.id = p_event_id
    AND e.deleted_at IS NULL
    AND g.deleted_at IS NULL
    AND ((g.privacy_level <> 'secret_group'
          AND (g.parent_id IS NULL OR g.audience = 'open'
               OR app_user_in_group(g.parent_id, nullif(current_setting('app.user_id', true), '')::bigint)))
         OR app_is_active_member(g.id))
  -- The order `groupsForEvents` gives: clients open the first.
  ORDER BY eg.created_at, g.id
$$;--> statement-breakpoint

DROP POLICY IF EXISTS group_ranks_select ON group_ranks;--> statement-breakpoint
CREATE POLICY group_ranks_select ON group_ranks FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM groups g
     WHERE g.id = group_ranks.group_id
       AND g.deleted_at IS NULL
       AND ((g.privacy_level <> 'secret_group'
             AND (g.parent_id IS NULL OR g.audience = 'open'
                  OR app_user_in_group(g.parent_id, nullif(current_setting('app.user_id', true), '')::bigint)))
            OR app_is_effective_member(g.id))
  ));--> statement-breakpoint

-- THE SHELL RULE (P10), the SQL twin of src/db/visibility.ts#groupExists:
-- a live group, unless it is a members-only sub-group and the viewer is
-- neither an effective member of it nor of its parent, nor platform staff
-- (staff get the shell, never the content, P8).
--
-- The members-only half is a definer function, called only for the rare row
-- that is a members-only sub-group (the two column tests short-circuit it
-- for every other row). Written inline, the subquery cost every query that
-- touches `groups` a planned SubPlan, which measurably slowed the media ACL
-- (test/media-matrix.test.ts) on rows that never needed it.
--
-- Narrowing a policy can WIDEN a `NOT EXISTS (SELECT ... FROM groups ...)` in
-- an invoker function or query; the PR lists each one (none changes meaning).
CREATE OR REPLACE FUNCTION app_members_only_shell_visible(p_group_id bigint, p_parent_id bigint)
  RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER PARALLEL SAFE
  SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (SELECT 1 FROM effective_memberships em
                  WHERE em.user_id = nullif(current_setting('app.user_id', true), '')::bigint
                    AND em.group_id IN (p_group_id, p_parent_id)
                    AND em.is_content_visible)
      OR EXISTS (SELECT 1 FROM users u
                  WHERE u.id = nullif(current_setting('app.user_id', true), '')::bigint
                    AND (u.admin OR u.moderator)
                    AND u.deleted_at IS NULL)
$$;--> statement-breakpoint

REVOKE ALL ON FUNCTION app_members_only_shell_visible(bigint, bigint) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_members_only_shell_visible(bigint, bigint) TO theta_app;--> statement-breakpoint

DROP POLICY IF EXISTS groups_select ON groups;--> statement-breakpoint
CREATE POLICY groups_select ON groups FOR SELECT
  USING (
    deleted_at IS NULL
    AND (parent_id IS NULL
         OR audience = 'open'
         OR app_members_only_shell_visible(id, parent_id))
  );
