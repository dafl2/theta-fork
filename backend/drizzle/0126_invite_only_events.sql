-- ===========================================================================
-- INVITE-ONLY EVENTS ("Efter invitation") — theta-internal/plans/superpowers/specs/2026-10-30-invite-only-events.md
-- ===========================================================================
--
-- One event setting, `invite_only`: an RSVP needs an editor's approval,
-- except for an active account whose e-mail is on the event's invite list.
-- The invitations themselves go out OUTSIDE Theta (a spreadsheet, a
-- newsletter); Theta gets the list of e-mails.
--
--   STORAGE   two new `rsvp_status` values on the existing `event_rsvps` row
--             (one row per person per event): `requested` — waiting on the
--             editors — and `declined` — final for the requester, reversible
--             by an editor. Neither is an ANSWER. Every reader of
--             `event_rsvps` that counts, lists or opens anything already
--             names the statuses it means (`'going'`, `'interested'`,
--             `'not_going'`) rather than "any row", and the one SQL reader —
--             the attendee arm of `app_can_see_event` (drizzle/0102) — says
--             `status IN ('going', 'interested')`, so neither new value opens
--             a thing. The application readers are audited in
--             src/data/events.ts (`ATTENDING_RSVP`).
--
--   THE LIST  `event_invitees (event_id, email)`, e-mails trimmed and
--             lower-cased, unique per event. Purged ~30 days after the event
--             ends by a scheduled job, and with the event by the cascade.
--
--   THE ARM   being listed opens the event — its page AND its inside — to a
--             signed-in, ACTIVE, non-staged account whose
--             `lower(btrim(users.email))` is on the list of an event that is
--             invite-only RIGHT NOW. Switching `invite_only` off withdraws it,
--             as switching a public event private withdraws the public arm.
--             Twin of `eventInvited` in src/db/visibility.ts.
--
-- EXPAND-ONLY. New columns and a new table the previous build never names;
-- functions whose signatures and RETURNS are unchanged and only wider. The
-- previous build never writes a new enum value. NOT every one of its readers
-- names its statuses, though: its `myRsvp`, attendee sheet and `DELETE /rsvp`
-- do not, so a `requested`/`declined` row a new pod writes DURING the rolling
-- deploy can surface wrongly on an old pod (a 500 on that event's page, a
-- requester listed as an answer). Accepted: such rows need an event switched
-- to invite-only by the new build within the minutes the old pods still
-- serve, and nothing is lost — it is right again once they are gone.
--
-- The two enum values are not USED in this migration — the functions below
-- name only the old values — which is what lets `ADD VALUE` run inside the
-- migrator's transaction (as 0070's 'login').

ALTER TYPE rsvp_status ADD VALUE IF NOT EXISTS 'requested';--> statement-breakpoint
ALTER TYPE rsvp_status ADD VALUE IF NOT EXISTS 'declined';--> statement-breakpoint

ALTER TABLE events ADD COLUMN IF NOT EXISTS invite_only boolean NOT NULL DEFAULT false;--> statement-breakpoint

-- The request's own text and its decision. `decided_by_id` is for the record
-- (and the data export's honesty), never the wire: a decline is presented as
-- from "the organisers".
ALTER TABLE event_rsvps ADD COLUMN IF NOT EXISTS request_note text;--> statement-breakpoint
ALTER TABLE event_rsvps ADD COLUMN IF NOT EXISTS response_message text;--> statement-breakpoint
ALTER TABLE event_rsvps ADD COLUMN IF NOT EXISTS decided_by_id bigint;--> statement-breakpoint
ALTER TABLE event_rsvps ADD COLUMN IF NOT EXISTS decided_at timestamptz;--> statement-breakpoint
ALTER TABLE event_rsvps DROP CONSTRAINT IF EXISTS event_rsvps_decided_by_id_users_id_fk;--> statement-breakpoint
ALTER TABLE event_rsvps ADD CONSTRAINT event_rsvps_decided_by_id_users_id_fk
  FOREIGN KEY (decided_by_id) REFERENCES users(id) ON DELETE SET NULL NOT VALID;--> statement-breakpoint
ALTER TABLE event_rsvps VALIDATE CONSTRAINT event_rsvps_decided_by_id_users_id_fk;--> statement-breakpoint
-- "Bliv også medlem af <gruppe>" asked WITH a request: the sign-up group the
-- requester asked to join, joined only if and when they are approved — never
-- while the request waits (OSO-785's rule: the join rides on `going`).
ALTER TABLE event_rsvps ADD COLUMN IF NOT EXISTS join_group_id bigint;--> statement-breakpoint
ALTER TABLE event_rsvps DROP CONSTRAINT IF EXISTS event_rsvps_join_group_id_groups_id_fk;--> statement-breakpoint
ALTER TABLE event_rsvps ADD CONSTRAINT event_rsvps_join_group_id_groups_id_fk
  FOREIGN KEY (join_group_id) REFERENCES groups(id) ON DELETE SET NULL NOT VALID;--> statement-breakpoint
ALTER TABLE event_rsvps VALIDATE CONSTRAINT event_rsvps_join_group_id_groups_id_fk;--> statement-breakpoint

-- The signed-out sign-up form's note (`POST /events/{id}/signups`), riding on
-- the mailed token beside the name until the click proves the address — and
-- only used if that click lands as a request.
ALTER TABLE email_tokens ADD COLUMN IF NOT EXISTS event_note text;--> statement-breakpoint

-- ── the invite list ─────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS event_invitees (
  event_id bigint NOT NULL
    CONSTRAINT event_invitees_event_id_events_id_fk REFERENCES events(id) ON DELETE CASCADE,
  email text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS event_invitees_event_id_email_key ON event_invitees (event_id, email);--> statement-breakpoint
-- "Which events is this address invited to": the per-person lookups.
CREATE INDEX IF NOT EXISTS event_invitees_email_idx ON event_invitees (email);--> statement-breakpoint

-- ── who may manage an event's attendance ────────────────────────────────────
-- `canEdit` in src/data/events.ts#eventViewerFactsFor, as a backstop: the
-- creator, an active admin of a live group the event is in, or a co-editor in
-- force. (The TS rule is a hair narrower — the creator of a GROUP's event
-- must also still be a member — and it is the one the routes enforce.)
CREATE OR REPLACE FUNCTION app_can_manage_event(p_event_id bigint) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
  SELECT app_current_user_id() IS NOT NULL AND EXISTS (
    SELECT 1 FROM events e
     WHERE e.id = p_event_id
       AND (e.author_id = app_current_user_id()
            OR EXISTS (SELECT 1 FROM event_groups eg
                         JOIN groups g ON g.id = eg.group_id AND g.deleted_at IS NULL
                        WHERE eg.event_id = e.id AND app_is_group_admin(eg.group_id))
            OR EXISTS (SELECT 1 FROM app_event_editor_ids(e.id) ed
                        WHERE ed.user_id = app_current_user_id()))
  )
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app_can_manage_event(bigint) FROM PUBLIC;--> statement-breakpoint

-- ── the listed arm ──────────────────────────────────────────────────────────
-- SECURITY DEFINER: the list is the editors' to read (policy below), and the
-- question asked here is only "am I on it".
CREATE OR REPLACE FUNCTION app_viewer_is_invited(p_event_id bigint) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER PARALLEL SAFE
  SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM events e
      JOIN users u ON u.id = nullif(current_setting('app.user_id', true), '')::bigint
      JOIN event_invitees ei ON ei.event_id = e.id AND ei.email = lower(btrim(u.email))
     WHERE e.id = p_event_id
       AND e.invite_only
       AND u.active
       AND NOT u.staged
       AND u.deleted_at IS NULL
  )
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app_viewer_is_invited(bigint) FROM PUBLIC;--> statement-breakpoint

-- Who may OPEN an event (events_all): 0102's rule, plus the listed arm.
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
  OR app_viewer_is_invited(p_event_id)
$$;--> statement-breakpoint

-- Who may see an event's INSIDE: 0102's rule, plus the listed arm — an
-- invited guest reads the discussion of the event they were invited to. The
-- attendee arm is unchanged and already reads only going/interested rows.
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

-- The list is the editors'. A reader may also see the row naming their OWN
-- address, which is what lets `eventInvited` in src/db/visibility.ts — run
-- under the reader's RLS — find it; nobody else's address is ever read.
-- Writes are the route's decision (`can.manageAttendance`); the policy keeps
-- them to editors.
ALTER TABLE event_invitees ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE event_invitees FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS event_invitees_select ON event_invitees;--> statement-breakpoint
CREATE POLICY event_invitees_select ON event_invitees FOR SELECT
  USING (
    app_can_manage_event(event_id)
    -- Qualified: inside the subquery a bare `email` is `users.email`.
    OR EXISTS (SELECT 1 FROM users u
                WHERE u.id = app_current_user_id()
                  AND lower(btrim(u.email)) = event_invitees.email)
  );--> statement-breakpoint
DROP POLICY IF EXISTS event_invitees_insert ON event_invitees;--> statement-breakpoint
CREATE POLICY event_invitees_insert ON event_invitees FOR INSERT
  WITH CHECK (app_can_manage_event(event_id));--> statement-breakpoint
DROP POLICY IF EXISTS event_invitees_update ON event_invitees;--> statement-breakpoint
CREATE POLICY event_invitees_update ON event_invitees FOR UPDATE
  USING (app_can_manage_event(event_id))
  WITH CHECK (app_can_manage_event(event_id));--> statement-breakpoint
DROP POLICY IF EXISTS event_invitees_delete ON event_invitees;--> statement-breakpoint
CREATE POLICY event_invitees_delete ON event_invitees FOR DELETE
  USING (app_can_manage_event(event_id));--> statement-breakpoint

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'theta_app') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON event_invitees TO theta_app';
    EXECUTE 'GRANT EXECUTE ON FUNCTION app_can_manage_event(bigint) TO theta_app';
    EXECUTE 'GRANT EXECUTE ON FUNCTION app_viewer_is_invited(bigint) TO theta_app';
  END IF;
END $$;
