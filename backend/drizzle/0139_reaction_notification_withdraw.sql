-- ===========================================================================
-- A REACTION TAKEN BACK TAKES ITS NOTIFICATION WITH IT — OSO-1470
--
-- The other half of quirk NP4. Discourse's `on_reaction_removed` destroyed
-- the author's bell row; the port did not, so a reaction made and taken back
-- left a row ("Lars reagerede med ❤️ på din kommentar") over a comment with
-- no pill on it. 0078 made the row follow an emoji swap; this deletes it when
-- the reactor holds no reaction on the post any more. The caller decides
-- which: it rewrites through 0078 while an emoji remains, and calls this
-- when none does.
--
-- The same wall as 0048 and 0078, passed the same way: the row belongs to the
-- RECIPIENT, `notifications` is owner-only (drizzle/0004), and the request is
-- the REACTOR's. Exactly as narrow as 0078: theta_reaction (1001) rows only,
-- and only rows whose actor is the CALLER (`app_current_user_id()`, not a
-- parameter), so a member can only withdraw what their own reaction raised.
-- Read rows too, as Discourse did. A queued e-mail goes with the row
-- (`pending_notification_emails` cascades). The PUSH does not: a post
-- reaction's push has no hold (`pushHoldSeconds` is 0 outside DMs), so by the
-- time the reaction is taken back it has usually gone out, and what this
-- withdraws is the bell row.
--
-- It also checks for itself that the caller holds no reaction on the post
-- any more, so it cannot remove the notification of a reaction that stands,
-- whatever the caller passes.
--
-- Returns whether an UNREAD row went: that moved the recipient's badge, and
-- the caller syncs it after commit (`badge-sync.ts`).
--
-- Expand-only: a new function, nothing an older pod calls is changed.
-- ===========================================================================

CREATE OR REPLACE FUNCTION app_withdraw_reaction_notification(
  p_user_id bigint,
  p_post_id bigint
)
RETURNS boolean
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH gone AS (
    DELETE FROM notifications n
     WHERE n.user_id = p_user_id
       AND n.post_id = p_post_id
       AND n.actor_id = app_current_user_id()
       AND n.notification_type = 1001
       AND NOT EXISTS (
         SELECT 1 FROM reactions r
          WHERE r.post_id = p_post_id
            AND r.user_id = app_current_user_id())
    RETURNING n.read
  )
  SELECT coalesce(bool_or(NOT gone.read), false) FROM gone;
$$;--> statement-breakpoint

COMMENT ON FUNCTION app_withdraw_reaction_notification(bigint, bigint) IS
  'Delete the CALLER''s own reaction notifications for this post when they '
  'hold no reaction on it (a no-op while they still do). SECURITY DEFINER because notifications are '
  'owner-only and the row belongs to the recipient. OSO-1470.';--> statement-breakpoint

REVOKE ALL ON FUNCTION app_withdraw_reaction_notification(bigint, bigint) FROM PUBLIC;--> statement-breakpoint

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'theta_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION app_withdraw_reaction_notification(bigint, bigint) TO theta_app';
  END IF;
END $$;
