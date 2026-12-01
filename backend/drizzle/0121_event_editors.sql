-- ===========================================================================
-- EVENT CO-EDITORS, A GROUP AS ORGANIZER, AND MUTING AN EVENT (OSO-1228)
-- ===========================================================================
--
-- Expand-only: a nullable column and two new tables the previous build never
-- reads, and one new function. Safe for the rolling deploy. Nothing is
-- backfilled: every existing event keeps its creator as its only organizer.

-- ── the organizer group ─────────────────────────────────────────────────────
-- NULL = the creator organizes it. Set, the page names this group alone, and
-- the creator is an ordinary editor (may edit, may not delete). The event
-- routes keep it to one of the event's own groups.
ALTER TABLE events ADD COLUMN IF NOT EXISTS host_group_id bigint;--> statement-breakpoint
ALTER TABLE events DROP CONSTRAINT IF EXISTS events_host_group_id_groups_id_fk;--> statement-breakpoint
ALTER TABLE events ADD CONSTRAINT events_host_group_id_groups_id_fk
  FOREIGN KEY (host_group_id) REFERENCES groups(id) ON DELETE SET NULL NOT VALID;--> statement-breakpoint
ALTER TABLE events VALIDATE CONSTRAINT events_host_group_id_groups_id_fk;--> statement-breakpoint

-- ── co-editors ──────────────────────────────────────────────────────────────
-- A row is a grant that holds only while its person is an ACTIVE member of
-- one of the event's groups: leaving keeps the row and drops the rights, and
-- rejoining brings them back. `app_event_editor_ids` below is the one place
-- that rule is spelled.
CREATE TABLE IF NOT EXISTS event_editors (
  event_id bigint NOT NULL
    CONSTRAINT event_editors_event_id_events_id_fk REFERENCES events(id) ON DELETE CASCADE,
  user_id bigint NOT NULL
    CONSTRAINT event_editors_user_id_users_id_fk REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS event_editors_event_id_user_id_key ON event_editors (event_id, user_id);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS event_editors_user_id_idx ON event_editors (user_id);--> statement-breakpoint

-- Who edits an event is said on its page, so it is read as the event is.
-- Writes are the route's decision (creator, an admin of its groups); the
-- policy only keeps them inside events the writer can see.
ALTER TABLE event_editors ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE event_editors FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS event_editors_all ON event_editors;--> statement-breakpoint
CREATE POLICY event_editors_all ON event_editors FOR ALL
  USING (app_can_see_event(event_id) OR app_event_is_public(event_id))
  WITH CHECK (app_can_see_event(event_id));--> statement-breakpoint

-- The editors whose grant is in force: an ACTIVE membership in a live group
-- the event is shared in. SECURITY DEFINER because that membership may be in
-- a group the reader cannot list the members of (a stranger opening a public
-- event, a guest signing up to it), as `app_event_member_ids` (drizzle/0090).
-- Answers nothing to somebody who may not open the event.
CREATE OR REPLACE FUNCTION app_event_editor_ids(p_event_id bigint)
RETURNS TABLE (user_id bigint)
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
  SELECT ee.user_id
    FROM event_editors ee
   WHERE ee.event_id = p_event_id
     AND (app_can_see_event(p_event_id) OR app_event_is_public(p_event_id))
     AND EXISTS (
       SELECT 1 FROM event_groups eg
       JOIN groups g ON g.id = eg.group_id AND g.deleted_at IS NULL
       JOIN memberships m ON m.group_id = eg.group_id AND m.status = 'active'
      WHERE eg.event_id = p_event_id
        AND m.user_id = ee.user_id
     )
   ORDER BY ee.created_at, ee.user_id
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app_event_editor_ids(bigint) FROM PUBLIC;--> statement-breakpoint

-- `app_sync_event_cards` (drizzle/0119) re-checks its caller as "the creator
-- or an admin of one of the event's groups", which refused a co-editor's
-- every edit (the card follows the edit). The same function with one arm
-- more — `app_event_editor_ids` — and otherwise unchanged, body and shape.
CREATE OR REPLACE FUNCTION app_sync_event_cards(
  p_event_id bigint,
  p_body_raw text,
  p_body_html text,
  p_body_blocks jsonb,
  p_created boolean
) RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_me bigint := app_current_user_id();
  v_groups bigint[];
BEGIN
  IF v_me IS NULL OR NOT EXISTS (
    SELECT 1 FROM events e
     WHERE e.id = p_event_id
       AND (e.author_id = v_me
            OR EXISTS (SELECT 1 FROM event_groups eg
                        WHERE eg.event_id = e.id AND app_is_group_admin(eg.group_id))
            OR EXISTS (SELECT 1 FROM app_event_editor_ids(e.id) ed WHERE ed.user_id = v_me))
  ) THEN
    RAISE EXCEPTION 'not an editor of event %', p_event_id
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  v_groups := ARRAY(
    SELECT eg.group_id
      FROM event_groups eg
      JOIN events e ON e.id = eg.event_id
      JOIN groups g ON g.id = eg.group_id
     WHERE eg.event_id = p_event_id
       AND e.deleted_at IS NULL
       AND g.deleted_at IS NULL
       AND (NOT e.is_private OR g.privacy_level <> 'public_group'));

  UPDATE posts
     SET deleted_at = now()
   WHERE event_id = p_event_id
     AND deleted_at IS NULL
     AND NOT (group_id = ANY (v_groups));

  IF p_body_raw IS NULL THEN
    RETURN;
  END IF;

  IF NOT p_created THEN
    UPDATE posts
       SET body_raw = p_body_raw, body_html = p_body_html,
           body_blocks = p_body_blocks, edited_at = now()
     WHERE event_id = p_event_id
       AND deleted_at IS NULL;
  END IF;

  IF p_created OR EXISTS (SELECT 1 FROM posts a WHERE a.event_id = p_event_id) THEN
    INSERT INTO posts (container_type, container_id, group_id, author_id,
                       body_raw, body_html, body_blocks, event_id,
                       bumped_at, published_at)
    SELECT 'group', el.group_id, el.group_id, e.author_id,
           p_body_raw, p_body_html, p_body_blocks, e.id, now(), now()
      FROM unnest(v_groups) AS el(group_id)
      JOIN events e ON e.id = p_event_id
     WHERE NOT EXISTS (
       SELECT 1 FROM posts c
        WHERE c.event_id = p_event_id AND c.group_id = el.group_id
          AND c.deleted_at IS NULL);
  END IF;
END
$$;--> statement-breakpoint

COMMENT ON FUNCTION app_sync_event_cards(bigint, text, text, jsonb, boolean) IS
  'Writes an event''s feed cards (posts.event_id) in every eligible host group, '
  'retires the ineligible ones. Caller must be the event''s creator, an admin '
  'of one of its groups or a co-editor in force. NULL body: retire only.';--> statement-breakpoint

-- ── muting an event ─────────────────────────────────────────────────────────
-- One row per person who switched an event's notifications off. Read by the
-- notification chokepoint for every recipient, inside whoever's transaction
-- caused the notification, so SELECT is open as `notification_preferences`'
-- is (drizzle/0004); only the person themselves writes.
CREATE TABLE IF NOT EXISTS event_mutes (
  event_id bigint NOT NULL
    CONSTRAINT event_mutes_event_id_events_id_fk REFERENCES events(id) ON DELETE CASCADE,
  user_id bigint NOT NULL
    CONSTRAINT event_mutes_user_id_users_id_fk REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS event_mutes_event_id_user_id_key ON event_mutes (event_id, user_id);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS event_mutes_user_id_idx ON event_mutes (user_id);--> statement-breakpoint

ALTER TABLE event_mutes ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE event_mutes FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS event_mutes_select ON event_mutes;--> statement-breakpoint
CREATE POLICY event_mutes_select ON event_mutes FOR SELECT USING (true);--> statement-breakpoint
DROP POLICY IF EXISTS event_mutes_insert ON event_mutes;--> statement-breakpoint
CREATE POLICY event_mutes_insert ON event_mutes FOR INSERT
  WITH CHECK (user_id = app_current_user_id());--> statement-breakpoint
DROP POLICY IF EXISTS event_mutes_delete ON event_mutes;--> statement-breakpoint
CREATE POLICY event_mutes_delete ON event_mutes FOR DELETE
  USING (user_id = app_current_user_id());--> statement-breakpoint

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'theta_app') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON event_editors, event_mutes TO theta_app';
    EXECUTE 'GRANT EXECUTE ON FUNCTION app_event_editor_ids(bigint) TO theta_app';
  END IF;
END $$;
