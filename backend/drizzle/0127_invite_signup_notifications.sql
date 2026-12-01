-- ===========================================================================
-- SIGNUP NOTIFICATIONS PER INVITE LINK — theta-internal/plans/superpowers/specs/2026-11-02-invite-signup-notifications-design.md
-- ===========================================================================
--
--   THE SWITCH  `personal_invite_links.notify_signups`: whether somebody
--               activating through THIS link tells its creator (OSO-1271 §1).
--               DEFAULT true, so every link made before this keeps telling
--               its creator exactly as it did; only a creator who switches a
--               link off hears nothing from it.
--
--   THE PUSH    `notifications.push_held_at` / `pushed_at`: the two stamps the
--               grouped signup push (invitee_joined, event_rsvp and
--               event_attendance_requested) uses to hold a push for a short
--               window and to know it has gone out. The code in this same
--               release reads and writes them; the migration only adds them. Both nullable,
--               both NULL on every existing row (= "never held, never
--               pushed through the grouping path").
--
-- Additive and idempotent: ADD COLUMN IF NOT EXISTS, a constant default (no
-- table rewrite on PG 11+).
ALTER TABLE personal_invite_links ADD COLUMN IF NOT EXISTS notify_signups boolean NOT NULL DEFAULT true;--> statement-breakpoint
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS push_held_at timestamptz;--> statement-breakpoint
ALTER TABLE notifications ADD COLUMN IF NOT EXISTS pushed_at timestamptz;
--> statement-breakpoint

-- ── reading the switch as the newcomer ──────────────────────────────────────
-- `tellInviterOfActivation` runs under the NEWCOMER's session, and
-- `personal_invite_links_own` (0087) shows a link to its creator alone, so a
-- plain join would see no row and read "not switched off". This hands back
-- that one boolean for the caller's OWN account: NULL when they came in by no
-- personal link, so a probe learns nothing about anybody else's links.
CREATE OR REPLACE FUNCTION app_own_invite_link_notifies(p_user_id bigint)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT l.notify_signups
  FROM users u
  JOIN personal_invite_links l ON l.id = u.invite_link_id
  WHERE u.id = p_user_id
    AND p_user_id = app_current_user_id()
$$;--> statement-breakpoint

COMMENT ON FUNCTION app_own_invite_link_notifies(bigint) IS
  'Whether the personal invitation link the CALLER came in through notifies '
  'its creator of signups (OSO-1271). NULL for any other user or no link.';--> statement-breakpoint

REVOKE ALL ON FUNCTION app_own_invite_link_notifies(bigint) FROM PUBLIC;--> statement-breakpoint

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'theta_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION app_own_invite_link_notifies(bigint) TO theta_app';
  END IF;
END $$;
