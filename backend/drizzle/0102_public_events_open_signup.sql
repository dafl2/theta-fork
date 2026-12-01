-- ===========================================================================
-- PUBLIC EVENTS, OPEN SIGN-UP AND ATTENDEES (OSO-785)
-- ===========================================================================
--
-- Three columns on `events`, one on `memberships`, and two new arms in the
-- event predicates — the RLS twins of `eventPublic` / `eventAttendee` in
-- src/db/visibility.ts.
--
--   PUBLIC ARM     `is_public AND NOT is_private` and some live hosting group
--                  has `allow_public_posts` (the group's kill switch for public
--                  posts is the kill switch for public events too). Opens the
--                  EVENT ROW and its host chips and counts to anybody —
--                  `events`, `event_groups`, `event_rsvps` — and NOTHING
--                  inside it: `app_can_see_event`, which `posts_all`,
--                  `app_can_see_post`, the attachment and flag policies read,
--                  does not get it. The discussion stays members' (and
--                  attendees').
--
--   ATTENDEE ARM   the viewer has a `going`/`interested` RSVP on an event the
--                  PUBLIC ARM holds for. Opens its discussion too, so it goes
--                  into `app_can_see_event` (in `app_event_visible` the public
--                  arm already covers it). An RSVP on a members-only event —
--                  left by somebody who has since left or been banned — opens
--                  nothing, and neither does one on an event that stopped
--                  being public.
--
-- NO BACKFILL. `is_private` defaults false, so reading `NOT is_private` as
-- "public" would expose every existing event of a private group.
--
-- EXPAND-ONLY: new columns the previous build never names, and functions whose
-- signatures and RETURNS are unchanged — only wider, which the previous build's
-- own predicate still narrows during a rolling deploy.

ALTER TABLE events ADD COLUMN IF NOT EXISTS is_public boolean NOT NULL DEFAULT false;--> statement-breakpoint
ALTER TABLE events ADD COLUMN IF NOT EXISTS open_signup boolean NOT NULL DEFAULT false;--> statement-breakpoint
ALTER TABLE events ADD COLUMN IF NOT EXISTS signup_group_id bigint;--> statement-breakpoint
ALTER TABLE events ADD CONSTRAINT events_signup_group_id_groups_id_fk
  FOREIGN KEY (signup_group_id) REFERENCES groups(id) ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE memberships ADD COLUMN IF NOT EXISTS via_event_id bigint;--> statement-breakpoint
ALTER TABLE memberships ADD CONSTRAINT memberships_via_event_id_events_id_fk
  FOREIGN KEY (via_event_id) REFERENCES events(id) ON DELETE SET NULL;--> statement-breakpoint

-- ── the public arm ──────────────────────────────────────────────────────────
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
       )
  )
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app_event_is_public(bigint) FROM PUBLIC;--> statement-breakpoint

-- ── who may open an event (events_all) — 0010's rule, plus the public arm ──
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
    OR app_event_is_public(p_event_id)
  END
$$;--> statement-breakpoint

-- ── who may see an event's INSIDE — its discussion, its attendees ──────────
-- 0010's rule plus the attendee arm (an RSVP on a PUBLIC event), and NOT the
-- public arm itself. Read by
-- `posts_all`, `app_can_see_post`, the `post_attachments` and
-- `moderation_flags` policies (drizzle/0090) and the `app_event_*` helpers.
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

-- ── the shell of a public event: which groups host it, how many are coming ──
-- The page a stranger opens names its groups and counts its RSVPs; WHO is
-- coming stays signed-in and members'/attendees' (`GET /events/{id}/rsvps`
-- and `goingAvatars` apply `eventListed`). The counts have to be read past
-- this policy for the capacity lock to count every seat, which is why the
-- rows are admitted rather than counted by a definer function.
DROP POLICY IF EXISTS event_groups_all ON event_groups;--> statement-breakpoint
CREATE POLICY event_groups_all ON event_groups FOR ALL
  USING (app_can_see_event(event_id) OR app_event_is_public(event_id))
  WITH CHECK (app_can_see_event(event_id));--> statement-breakpoint

DROP POLICY IF EXISTS event_rsvps_all ON event_rsvps;--> statement-breakpoint
CREATE POLICY event_rsvps_all ON event_rsvps FOR ALL
  USING (
    user_id = app_current_user_id()
    OR app_can_see_event(event_id)
    OR app_event_is_public(event_id)
  )
  WITH CHECK (
    user_id = app_current_user_id()
    OR app_can_see_event(event_id)
  );--> statement-breakpoint

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'theta_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION app_event_is_public(bigint) TO theta_app';
  END IF;
END $$;
