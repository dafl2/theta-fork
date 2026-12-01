-- ===========================================================================
-- effective_memberships — ONE ANSWER TO "WHAT IS THIS VIEWER TO THIS GROUP?"
-- ===========================================================================
--
-- WHY THIS EXISTS. The port carried the group-access rule in two places that
-- had drifted:
--
--   * `src/modules/groups/access.ts` honours INHERITED ADMIN — an active
--     `admin` of a group's PARENT administers the sub-group without holding a
--     membership row on it (`Theta::GroupAccess#effective_role`).
--   * The RLS policies in 0001/0006 knew about inheritance for WRITES
--     (`app_is_group_admin`) and deliberately not for READS
--     (`app_can_see_group_content`).
--
-- So a parent admin could administer a private sub-group's emoji and could not
-- read its posts or its media, and which answer you got depended on which
-- table the read went through. That is quirk G4/QR5, and it is the blocker the
-- API spec names in §1.9: a `can.moderate` computed by `access.ts` would
-- advertise a capability an RLS-backed read then refuses.
--
-- The resolution the spec asks for (§4.1 step 0) is a materialised
-- `effective_memberships` that BOTH layers consult. This migration builds it,
-- and points `src/db/visibility.ts`, `src/data/groups.ts#loadGroupAccess` and
-- every RLS helper at it.
--
-- ---------------------------------------------------------------------------
-- WHY A TRIGGER-MAINTAINED TABLE AND NOT `CREATE MATERIALIZED VIEW`
-- ---------------------------------------------------------------------------
--
-- A Postgres MATERIALIZED VIEW can only be refreshed WHOLESALE, and
-- `REFRESH ... CONCURRENTLY` cannot run inside a transaction. Any refresh
-- cadence is therefore a STALENESS WINDOW on an access-control predicate: an
-- expelled member keeps reading a private group, and a promoted admin cannot
-- moderate, until the next refresh. The only thing the materialisation buys is
-- speed, and the spec's priority order is (1) correctness and security,
-- (2) data model, (3) getting it running — with performance explicitly barred
-- as a justification at this scale.
--
-- So the materialisation is a REAL TABLE maintained by triggers, in the SAME
-- TRANSACTION as the write that changed the answer. It is never stale, at any
-- instant, for any reader. The definition is written EXACTLY ONCE, in the view
-- `effective_memberships_source` below; the table is only ever loaded from it,
-- by `app_sync_effective_memberships()` (incremental, from the triggers) or
-- `app_rebuild_effective_memberships()` (wholesale, for migrations and for the
-- drift test in test/effective-memberships.test.ts, which asserts the table
-- and the view agree row for row).
--
-- ---------------------------------------------------------------------------
-- THE BEHAVIOUR CHANGE THIS LANDS, STATED PLAINLY
-- ---------------------------------------------------------------------------
--
-- `app_can_see_group_content` and `groups_select` now have an inherited-admin
-- arm. A parent group's admin can, from this migration on, READ a private or
-- secret sub-group's posts, media, documents and shell — which is what
-- `access.ts#canSeeContent` has always told the service layer, and what the
-- admin screens for that sub-group already assume. It is an alignment of the
-- database with the layer above it, not a new grant: nothing can now be read
-- that `access.ts` did not already say was readable.
--> statement-breakpoint

-- --- 1. The rule, written once ---------------------------------------------
--
-- One row per (user, group) the viewer has ANY relationship to.
--
--   status              the DIRECT membership's status, or 'active' for a
--                       purely inherited admin (matching the virtual entry
--                       `access.ts#currentUserMembership` returns).
--   direct_role         the role on the membership row; NULL when inherited only.
--   role                the role as the API reports it — inheritance elevates
--                       to 'admin' (access.ts#currentUserMembership).
--   effective_role      the role for AUTHORISATION — NULL unless the viewer is
--                       active or inherits (access.ts#effectiveRole).
--   is_content_visible  may the viewer read this group's content on the
--                       strength of this row alone? (Public groups and platform
--                       staff are separate arms and are NOT in this table:
--                       neither is a membership.)
--
-- Inheritance deliberately does NOT check the parent's `deleted_at`, because
-- `groups.ts#parentAdminExpr` does not either. One rule, one behaviour.
CREATE OR REPLACE VIEW effective_memberships_source AS
WITH direct AS (
  SELECT m.user_id, m.group_id, m.status, m.role AS direct_role
    FROM memberships m
), inherited AS (
  SELECT DISTINCT pm.user_id, g.id AS group_id
    FROM groups g
    JOIN memberships pm ON pm.group_id = g.parent_id
   WHERE g.parent_id IS NOT NULL
     AND pm.status = 'active'
     AND pm.role   = 'admin'
)
SELECT
  coalesce(d.user_id,  i.user_id)  AS user_id,
  coalesce(d.group_id, i.group_id) AS group_id,
  coalesce(d.status, 'active'::membership_status) AS status,
  d.direct_role,
  (d.user_id IS NOT NULL) AS is_direct,
  (i.user_id IS NOT NULL) AS is_inherited,
  CASE WHEN i.user_id IS NOT NULL THEN 'admin'::membership_role
       ELSE d.direct_role END AS role,
  CASE WHEN i.user_id IS NOT NULL THEN 'admin'::membership_role
       WHEN d.status = 'active'   THEN d.direct_role
       ELSE NULL END AS effective_role,
  (i.user_id IS NOT NULL OR d.status = 'active') AS is_content_visible
FROM direct d
FULL OUTER JOIN inherited i
  ON i.user_id = d.user_id AND i.group_id = d.group_id;--> statement-breakpoint

COMMENT ON VIEW effective_memberships_source IS
  'The definition of effective group membership, incl. parent-admin inheritance. The TABLE effective_memberships is a trigger-maintained materialisation of exactly this. Never queried by the application: it bypasses the RLS on memberships.';--> statement-breakpoint

-- It reads `memberships` and `groups` as its OWNER, so it is not filtered by
-- their policies. The application must never see it; it reads the table, which
-- carries a policy of its own.
REVOKE ALL ON effective_memberships_source FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON effective_memberships_source FROM theta_app;--> statement-breakpoint

-- --- 2. The materialisation -------------------------------------------------
CREATE TABLE IF NOT EXISTS effective_memberships (
  user_id            bigint  NOT NULL REFERENCES users(id)  ON DELETE CASCADE,
  group_id           bigint  NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  status             membership_status NOT NULL,
  direct_role        membership_role,
  is_direct          boolean NOT NULL,
  is_inherited       boolean NOT NULL,
  role               membership_role,
  effective_role     membership_role,
  is_content_visible boolean NOT NULL,
  CONSTRAINT effective_memberships_pkey PRIMARY KEY (user_id, group_id)
);--> statement-breakpoint

COMMENT ON TABLE effective_memberships IS
  'Materialised effective_memberships_source, kept exact by triggers on memberships and groups. Derived: never written by the application.';--> statement-breakpoint

-- "Who is in this group" — the reverse of the primary key.
CREATE INDEX IF NOT EXISTS effective_memberships_group_id_idx
  ON effective_memberships (group_id, user_id);--> statement-breakpoint
-- The hot probe: "may this viewer see this group's content".
CREATE INDEX IF NOT EXISTS effective_memberships_visible_idx
  ON effective_memberships (user_id, group_id)
  WHERE is_content_visible;--> statement-breakpoint

-- --- 3. Loading it ----------------------------------------------------------
-- SECURITY DEFINER for the same reason every helper in 0001 is: it is called
-- from triggers running as the unprivileged application role, and it has to
-- read `memberships` and write a table the application may not write.

CREATE OR REPLACE FUNCTION app_sync_effective_memberships(p_group_ids bigint[])
  RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
BEGIN
  IF p_group_ids IS NULL OR cardinality(p_group_ids) = 0 THEN
    RETURN;
  END IF;

  -- DELETE and INSERT as two statements, not one data-modifying CTE: a CTE
  -- delete is not visible to the sibling insert's uniqueness check, so the
  -- one-statement form can raise a duplicate key on an unchanged row.
  DELETE FROM effective_memberships em WHERE em.group_id = ANY (p_group_ids);

  INSERT INTO effective_memberships
    (user_id, group_id, status, direct_role, is_direct, is_inherited,
     role, effective_role, is_content_visible)
  SELECT s.user_id, s.group_id, s.status, s.direct_role, s.is_direct,
         s.is_inherited, s.role, s.effective_role, s.is_content_visible
    FROM effective_memberships_source s
   WHERE s.group_id = ANY (p_group_ids);
END
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION app_rebuild_effective_memberships()
  RETURNS bigint
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
DECLARE
  n bigint;
BEGIN
  DELETE FROM effective_memberships;
  INSERT INTO effective_memberships
    (user_id, group_id, status, direct_role, is_direct, is_inherited,
     role, effective_role, is_content_visible)
  SELECT s.user_id, s.group_id, s.status, s.direct_role, s.is_direct,
         s.is_inherited, s.role, s.effective_role, s.is_content_visible
    FROM effective_memberships_source s;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END
$$;--> statement-breakpoint

COMMENT ON FUNCTION app_rebuild_effective_memberships() IS
  'Wholesale reload from effective_memberships_source. Correct at any time; the triggers make it unnecessary.';--> statement-breakpoint

-- --- 4. Keeping it exact ----------------------------------------------------
--
-- A membership change moves the answer for its own group AND for every
-- SUB-group of it (an admin of the parent inherits downward). A group changing
-- parent moves the answer for that group only.

CREATE OR REPLACE FUNCTION memberships_sync_effective() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
DECLARE
  gids bigint[] := ARRAY[]::bigint[];
BEGIN
  IF TG_OP <> 'INSERT' THEN gids := gids || OLD.group_id; END IF;
  IF TG_OP <> 'DELETE' THEN gids := gids || NEW.group_id; END IF;

  SELECT gids || coalesce(array_agg(c.id), ARRAY[]::bigint[])
    INTO gids
    FROM groups c
   WHERE c.parent_id = ANY (gids);

  PERFORM app_sync_effective_memberships(gids);
  RETURN NULL;
END
$$;--> statement-breakpoint

DROP TRIGGER IF EXISTS memberships_sync_effective_trg ON memberships;--> statement-breakpoint
CREATE TRIGGER memberships_sync_effective_trg
  AFTER INSERT OR UPDATE OR DELETE ON memberships
  FOR EACH ROW EXECUTE FUNCTION memberships_sync_effective();--> statement-breakpoint

CREATE OR REPLACE FUNCTION groups_sync_effective() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
BEGIN
  PERFORM app_sync_effective_memberships(ARRAY[NEW.id]);
  RETURN NULL;
END
$$;--> statement-breakpoint

DROP TRIGGER IF EXISTS groups_sync_effective_trg ON groups;--> statement-breakpoint
CREATE TRIGGER groups_sync_effective_trg
  AFTER INSERT OR UPDATE OF parent_id ON groups
  FOR EACH ROW EXECUTE FUNCTION groups_sync_effective();--> statement-breakpoint

-- --- 5. Backfill ------------------------------------------------------------
SELECT app_rebuild_effective_memberships();--> statement-breakpoint

-- --- 6. Who may read it -----------------------------------------------------
-- The application reads this table directly (`loadGroupAccess`), so it needs a
-- policy of its own — the same one `memberships` carries, plus "your own rows
-- are always yours". There is no INSERT/UPDATE/DELETE policy on purpose: the
-- table is derived, and the only writer is the SECURITY DEFINER sync above.
ALTER TABLE effective_memberships ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE effective_memberships FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS effective_memberships_select ON effective_memberships;--> statement-breakpoint
CREATE POLICY effective_memberships_select ON effective_memberships FOR SELECT
  USING (
    user_id = app_current_user_id()
    OR app_can_see_memberships(group_id)
  );--> statement-breakpoint

GRANT SELECT ON effective_memberships TO theta_app;--> statement-breakpoint

-- --- 7. The helpers, now sourced from ONE table -----------------------------
--
-- Written FLAT (the viewer read out of `current_setting` in each function
-- rather than through `app_current_user_id()`) for the reason 0006 measured
-- and documented: a SECURITY DEFINER function cannot be inlined, so a nested
-- call costs ~25 us PER ROW inside a policy.

/* The viewer's role in this group, inheritance included. NULL = no role.
   This is `access.ts#effectiveRole` and nothing else may re-derive it. */
CREATE OR REPLACE FUNCTION app_effective_role(p_group_id bigint)
  RETURNS membership_role
  LANGUAGE sql STABLE SECURITY DEFINER PARALLEL SAFE
  SET search_path = public, pg_temp
AS $$
  SELECT em.effective_role
    FROM effective_memberships em
   WHERE em.group_id = p_group_id
     AND em.user_id  = nullif(current_setting('app.user_id', true), '')::bigint
$$;--> statement-breakpoint

/* "The viewer holds a membership that lets them read this group" — an active
   membership, or an inherited admin. NOT the whole content rule: a public
   group is visible without any row at all. */
CREATE OR REPLACE FUNCTION app_is_effective_member(p_group_id bigint)
  RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER PARALLEL SAFE
  SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM effective_memberships em
     WHERE em.group_id = p_group_id
       AND em.user_id  = nullif(current_setting('app.user_id', true), '')::bigint
       AND em.is_content_visible
  )
$$;--> statement-breakpoint

/* UNCHANGED SEMANTICS: a DIRECT active membership row. Inheritance is not a
   membership, and the places that ask this question — "are you in this group"
   — mean the row. */
CREATE OR REPLACE FUNCTION app_is_active_member(p_group_id bigint) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER PARALLEL SAFE
  SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM effective_memberships em
     WHERE em.group_id = p_group_id
       AND em.user_id  = nullif(current_setting('app.user_id', true), '')::bigint
       AND em.is_direct
       AND em.status = 'active'
  )
$$;--> statement-breakpoint

/* UNCHANGED SEMANTICS, one source: direct admin OR the parent's admin. */
CREATE OR REPLACE FUNCTION app_is_group_admin(p_group_id bigint) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER PARALLEL SAFE
  SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM effective_memberships em
     WHERE em.group_id = p_group_id
       AND em.user_id  = nullif(current_setting('app.user_id', true), '')::bigint
       AND em.effective_role = 'admin'
  )
$$;--> statement-breakpoint

/* WIDENED — this is the G4 closure. Public group, active member, or the
   inherited admin `access.ts#canSeeContent` has always granted. */
CREATE OR REPLACE FUNCTION app_can_see_group_content(p_group_id bigint) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER PARALLEL SAFE
  SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
           SELECT 1 FROM groups g
            WHERE g.id = p_group_id
              AND g.deleted_at IS NULL
              AND g.privacy_level = 'public_group'
         )
      OR EXISTS (
           SELECT 1 FROM effective_memberships em
            WHERE em.group_id = p_group_id
              AND em.user_id  = nullif(current_setting('app.user_id', true), '')::bigint
              AND em.is_content_visible
         )
$$;--> statement-breakpoint

/* `app_can_see_post`'s group arm follows it. Rewritten from 0006's copy so the
   two do not drift; the conversation arm is untouched here and is removed by
   0011 with the enum value. */
CREATE OR REPLACE FUNCTION app_can_see_post(p_post_id bigint) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER PARALLEL SAFE
  SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM posts p
     WHERE p.id = p_post_id
       AND p.deleted_at IS NULL
       AND CASE WHEN p.container_type = 'conversation'
             THEN nullif(current_setting('app.user_id', true), '') IS NOT NULL
                  AND EXISTS (
                    SELECT 1 FROM conversation_participants cp
                     WHERE cp.conversation_id = p.container_id
                       AND cp.user_id = nullif(current_setting('app.user_id', true), '')::bigint
                  )
             ELSE EXISTS (
                    SELECT 1 FROM groups g
                     WHERE g.id = p.group_id
                       AND g.deleted_at IS NULL
                       AND g.privacy_level = 'public_group'
                  )
                  OR EXISTS (
                    SELECT 1 FROM effective_memberships em
                     WHERE em.group_id = p.group_id
                       AND em.user_id  = nullif(current_setting('app.user_id', true), '')::bigint
                       AND em.is_content_visible
                  )
           END
  )
$$;--> statement-breakpoint

/* 0006's fast membership-visibility predicate. Its arms 2 and 3 (own active
   membership; group admin including the parent's) are now ONE probe, because
   `is_content_visible` is exactly their union. The rest is unchanged, and
   test/rls-coverage.test.ts still pins it against the composed helpers. */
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

    -- The inherited-admin chip: the viewer can see a SUB-group of this one.
    ELSE EXISTS (
      SELECT 1 FROM groups c
       WHERE c.parent_id = p_group_id
         AND c.deleted_at IS NULL
         AND app_can_see_group_content(c.id)
    )
  END
$$;--> statement-breakpoint

/* 0006's event predicates. They ask the same question — "is the viewer an
   active member of one of the event's groups" — and an event is GROUP CONTENT,
   so they take the same answer. Leaving them behind would have produced a new
   incoherence in place of the one this migration removes: a parent group's
   admin who can read a sub-group's posts and documents but not the cover of
   its private event. Fully inline for the reason 0006 measured. */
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
                    AND g.privacy_level = 'public_group')
          OR EXISTS (SELECT 1 FROM effective_memberships em
                     WHERE em.group_id = eg.group_id
                       AND em.user_id = nullif(current_setting('app.user_id', true), '')::bigint
                       AND em.is_content_visible)
        )
    )
  END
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
                             AND g.privacy_level = 'public_group')
                   OR EXISTS (SELECT 1 FROM effective_memberships em
                              WHERE em.group_id = eg.group_id
                                AND em.user_id = nullif(current_setting('app.user_id', true), '')::bigint
                                AND em.is_content_visible)
                 )
             )
           END
      )
  )
$$;--> statement-breakpoint

-- --- 8. The one policy that has to move -------------------------------------
-- EXISTENCE. A secret group vanishes for everyone without a relationship to
-- it — and a parent group's admin now HAS one, so the sub-group they
-- administer stops being invisible to them.
DROP POLICY IF EXISTS groups_select ON groups;--> statement-breakpoint
CREATE POLICY groups_select ON groups FOR SELECT
  USING (
    deleted_at IS NULL
    AND (privacy_level <> 'secret_group' OR app_is_effective_member(id))
  );
