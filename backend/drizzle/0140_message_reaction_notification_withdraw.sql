-- ===========================================================================
-- A DM REACTION TAKEN BACK TAKES ITS NOTIFICATION WITH IT — OSO-1470
--
-- 0139's rule for a message. A reaction on a DM raises a push-only
-- `directMessage` (1016) row for the message's author, one per emoji ADDED
-- (`notifyMessageReaction`), held `DM_PUSH_HOLD_SECONDS` before it is sent.
-- Taking the emoji back now deletes that emoji's row, so a reaction undone
-- inside the hold is never pushed (`runPushJob` stops on a missing row), and
-- the reactor's other emojis keep their own rows.
--
-- Same wall, same way past it, same narrowness as 0078/0139: 1016 rows that
-- carry a `reaction` only (a message's own row has none), and only rows whose
-- actor is the CALLER. `p_user_id` is the message's author, and the scan is
-- bounded below by the message's own `created_at`, so the delete is a range
-- on `notifications_user_id_created_at_idx` rather than every row the author
-- has. A reaction can only be made on a PUBLISHED message, and publishing
-- stamps `messages.created_at` (`claimMessageForPublish`), so its row is
-- always newer. The five minutes are for the clocks: `notifications.created_at`
-- is stamped by the pod (`new Date()` in `insertNotification`), the message's
-- by the database.
--
-- Expand-only: a new function, nothing an older pod calls is changed.
-- ===========================================================================

CREATE OR REPLACE FUNCTION app_withdraw_message_reaction_notification(
  p_user_id    bigint,
  p_message_id bigint,
  p_emoji      text
)
RETURNS void
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  DELETE FROM notifications n
   WHERE n.user_id = p_user_id
     AND n.actor_id = app_current_user_id()
     AND n.notification_type = 1016
     AND n.data->>'message_id' = p_message_id::text
     AND n.data->>'reaction' = p_emoji
     AND n.created_at >= (SELECT m.created_at FROM messages m WHERE m.id = p_message_id)
                         - interval '5 minutes';
$$;--> statement-breakpoint

COMMENT ON FUNCTION app_withdraw_message_reaction_notification(bigint, bigint, text) IS
  'Delete the CALLER''s own reaction notification for this message and '
  'emoji, once taken back. SECURITY DEFINER because notifications are '
  'owner-only and the row belongs to the recipient. OSO-1470.';--> statement-breakpoint

REVOKE ALL ON FUNCTION app_withdraw_message_reaction_notification(bigint, bigint, text) FROM PUBLIC;--> statement-breakpoint

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'theta_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION app_withdraw_message_reaction_notification(bigint, bigint, text) TO theta_app';
  END IF;
END $$;
