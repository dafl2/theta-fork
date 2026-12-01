-- EVENT POSTS BELONG TO THEIR EVENT (2026-10-07).
--
-- A post in an event's discussion is read and written under the EVENT's rule,
-- not under the group it happens to be filed under. Everyone who can attend —
-- a member of any group the event is shared in — can read and write there, and
-- the moderators of all those groups moderate it as one team.
--
-- `posts.group_id` stays NOT NULL (it is the FK the rest of the schema leans
-- on) and still names one of the event's groups, but for an event post it no
-- longer decides who may see it: these policies branch on `container_type`.

-- ── who may see an event ────────────────────────────────────────────────────
-- `app_can_see_event` (drizzle/0010) already answers it — the event's creator,
-- or: a PRIVATE event's groups' members; any other event, whoever can see one
-- of its groups' content. The policies below reuse it.

-- ── who moderates an event ──────────────────────────────────────────────────
-- The moderators and admins of every group the event is shared in: one team.
CREATE OR REPLACE FUNCTION app_is_event_moderator(p_event_id bigint) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER PARALLEL SAFE
  SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM event_groups eg
     WHERE eg.event_id = p_event_id
       AND app_is_group_moderator(eg.group_id)
  )
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app_is_event_moderator(bigint) FROM PUBLIC;--> statement-breakpoint

-- ── a post's visibility follows its container ──────────────────────────────
DROP POLICY IF EXISTS posts_all ON posts;--> statement-breakpoint
CREATE POLICY posts_all ON posts FOR ALL
  USING (
    CASE WHEN container_type = 'event'
      THEN app_can_see_event(container_id)
      ELSE app_can_see_group_content(group_id)
    END
  )
  WITH CHECK (
    CASE WHEN container_type = 'event'
      THEN app_can_see_event(container_id)
      ELSE app_can_see_group_content(group_id)
    END
  );--> statement-breakpoint

-- Reactions and polls ask this one, so they follow the same rule.
CREATE OR REPLACE FUNCTION app_can_see_post(p_post_id bigint) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER PARALLEL SAFE
  SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM posts p
     WHERE p.id = p_post_id
       AND p.deleted_at IS NULL
       AND CASE WHEN p.container_type = 'event'
             THEN app_can_see_event(p.container_id)
             ELSE app_can_see_group_content(p.group_id)
           END
  )
$$;--> statement-breakpoint

-- ── flags on an event post: any of the event's moderators ──────────────────
-- A flag still carries the group it was filed under; a flag on an EVENT post is
-- also readable and resolvable by the moderators of every group the event is
-- shared in, so one moderator's verdict is the team's.
CREATE OR REPLACE FUNCTION app_flag_event_id(p_post_id bigint) RETURNS bigint
  LANGUAGE sql STABLE SECURITY DEFINER PARALLEL SAFE
  SET search_path = public, pg_temp
AS $$
  SELECT p.container_id FROM posts p
   WHERE p.id = p_post_id AND p.container_type = 'event'
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app_flag_event_id(bigint) FROM PUBLIC;--> statement-breakpoint

DROP POLICY IF EXISTS moderation_flags_select ON moderation_flags;--> statement-breakpoint
CREATE POLICY moderation_flags_select ON moderation_flags FOR SELECT
  USING (
    app_can_see_group_content(group_id) OR app_is_staff()
    OR (app_flag_event_id(post_id) IS NOT NULL AND app_can_see_event(app_flag_event_id(post_id)))
  );--> statement-breakpoint
DROP POLICY IF EXISTS moderation_flags_insert ON moderation_flags;--> statement-breakpoint
CREATE POLICY moderation_flags_insert ON moderation_flags FOR INSERT
  WITH CHECK (
    (
      app_can_see_group_content(group_id) OR app_is_staff()
      OR (app_flag_event_id(post_id) IS NOT NULL AND app_can_see_event(app_flag_event_id(post_id)))
    )
    -- As drizzle/0018: a report is filed as oneself, or by the system.
    AND (flagged_by_id IS NULL OR flagged_by_id = app_current_user_id())
  );--> statement-breakpoint
DROP POLICY IF EXISTS moderation_flags_update ON moderation_flags;--> statement-breakpoint
CREATE POLICY moderation_flags_update ON moderation_flags FOR UPDATE
  USING (
    app_is_group_moderator(group_id) OR app_is_staff()
    OR (app_flag_event_id(post_id) IS NOT NULL AND app_is_event_moderator(app_flag_event_id(post_id)))
  )
  WITH CHECK (
    app_is_group_moderator(group_id) OR app_is_staff()
    OR (app_flag_event_id(post_id) IS NOT NULL AND app_is_event_moderator(app_flag_event_id(post_id)))
  );--> statement-breakpoint
DROP POLICY IF EXISTS moderation_flags_delete ON moderation_flags;--> statement-breakpoint
CREATE POLICY moderation_flags_delete ON moderation_flags FOR DELETE
  USING (
    app_is_group_moderator(group_id) OR app_is_staff()
    OR (app_flag_event_id(post_id) IS NOT NULL AND app_is_event_moderator(app_flag_event_id(post_id)))
  );--> statement-breakpoint

-- ── attachments: written under the post's own rule ─────────────────────────
-- drizzle/0081 put attachment WRITES back on "the parent post's group
-- content". For an event post that is the event's rule, as for the post
-- itself above; a group post keeps 0081's rule exactly.
DO $$
DECLARE
  cmd text;
  pred text := 'EXISTS (SELECT 1 FROM posts p WHERE p.id = post_attachments.post_id AND CASE WHEN p.container_type = ''event'' THEN app_can_see_event(p.container_id) ELSE app_can_see_group_content(p.group_id) END)';
BEGIN
  FOREACH cmd IN ARRAY ARRAY['insert', 'update', 'delete'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON post_attachments', 'post_attachments_' || cmd || '_members');
    EXECUTE format(
      'CREATE POLICY %I ON post_attachments AS RESTRICTIVE FOR %s %s',
      'post_attachments_' || cmd || '_members', upper(cmd),
      CASE cmd
        WHEN 'insert' THEN format('WITH CHECK (%s)', pred)
        WHEN 'update' THEN format('USING (%s) WITH CHECK (%s)', pred, pred)
        ELSE format('USING (%s)', pred)
      END);
  END LOOP;
END
$$;--> statement-breakpoint

-- ── the strictest rule among the event's groups ────────────────────────────
-- What a write into an event's discussion is held to: every group the event
-- is shared in, its moderation mode and whether it allows anonymous posts, and
-- every group's word list. SECURITY DEFINER because a writer may be a member
-- of only one of those groups and the others' rows are hidden from them; only
-- someone who can see the event is answered, and the words go to the server's
-- matcher, never to a client.
CREATE OR REPLACE FUNCTION app_event_group_rules(p_event_id bigint)
RETURNS TABLE (group_id bigint, moderation_mode text, allow_anonymous_posts boolean)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
  SELECT g.id, g.moderation_mode::text, g.allow_anonymous_posts
    FROM event_groups eg
    JOIN groups g ON g.id = eg.group_id
   WHERE eg.event_id = p_event_id
     AND g.deleted_at IS NULL
     AND app_can_see_event(p_event_id)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app_event_group_rules(bigint) FROM PUBLIC;--> statement-breakpoint

CREATE OR REPLACE FUNCTION app_event_moderation_words(p_event_id bigint)
RETURNS TABLE (word text)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
  SELECT DISTINCT mw.word
    FROM event_groups eg
    JOIN moderation_words mw ON mw.group_id = eg.group_id
   WHERE eg.event_id = p_event_id
     AND app_can_see_event(p_event_id)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app_event_moderation_words(bigint) FROM PUBLIC;--> statement-breakpoint

-- ── who hears about an event post ──────────────────────────────────────────
-- The active members of every group the event is shared in, by group, for the
-- notification audiences of a post in its discussion. The writer may be in
-- only one of those groups, and the others' member lists are hidden from them
-- (`app_can_see_memberships`); answered only to someone who can see the event,
-- and only ever turned into notification rows by the server.
CREATE OR REPLACE FUNCTION app_event_member_ids(p_event_id bigint)
RETURNS TABLE (group_id bigint, user_id bigint)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
  SELECT m.group_id, m.user_id
    FROM event_groups eg
    JOIN groups g ON g.id = eg.group_id AND g.deleted_at IS NULL
    JOIN memberships m ON m.group_id = eg.group_id AND m.status = 'active'
   WHERE eg.event_id = p_event_id
     AND app_can_see_event(p_event_id)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app_event_member_ids(bigint) FROM PUBLIC;--> statement-breakpoint

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'theta_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION app_is_event_moderator(bigint) TO theta_app';
    EXECUTE 'GRANT EXECUTE ON FUNCTION app_flag_event_id(bigint) TO theta_app';
    EXECUTE 'GRANT EXECUTE ON FUNCTION app_event_group_rules(bigint) TO theta_app';
    EXECUTE 'GRANT EXECUTE ON FUNCTION app_event_moderation_words(bigint) TO theta_app';
    EXECUTE 'GRANT EXECUTE ON FUNCTION app_event_member_ids(bigint) TO theta_app';
  END IF;
END $$;
