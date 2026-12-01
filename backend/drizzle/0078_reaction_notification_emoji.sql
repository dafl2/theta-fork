-- ===========================================================================
-- A REACTION NOTIFICATION FOLLOWS THE REACTION — OSO-907
--
-- Swap 👍 for ❤️ and the author's bell row kept saying 👍 (quirk NP4: the port
-- skipped Discourse's `on_reaction_changed`). The row belongs to the RECIPIENT,
-- `notifications` is owner-only for UPDATE (drizzle/0004), and the request is
-- the REACTOR's — the same wall 0048 met for the read, passed the same way.
--
-- Narrow on purpose: it writes `data.reaction` and nothing else, only on
-- theta_reaction (1001) rows, and only on rows whose actor is the CALLER
-- (`app_current_user_id()`, not a parameter) — so a member can only re-word
-- what their own reaction said. Read rows too: a row the author has seen
-- still names the emoji. `p_user_id` is the post's author, so the update
-- rides `notifications_user_id_created_at_idx`.
-- ===========================================================================

CREATE OR REPLACE FUNCTION app_set_reaction_notification_emoji(
  p_user_id bigint,
  p_post_id bigint,
  p_emoji   text
)
RETURNS void
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  UPDATE notifications n
  SET data = jsonb_set(n.data, '{reaction}', to_jsonb(p_emoji))
  WHERE n.user_id = p_user_id
    AND n.post_id = p_post_id
    AND n.actor_id = app_current_user_id()
    AND n.notification_type = 1001
    AND n.data->>'reaction' IS DISTINCT FROM p_emoji;
$$;--> statement-breakpoint

COMMENT ON FUNCTION app_set_reaction_notification_emoji(bigint, bigint, text) IS
  'Rewrite data.reaction on the CALLER''s own reaction notifications for this '
  'post, after an emoji swap. SECURITY DEFINER because notifications are '
  'owner-only for UPDATE and the row belongs to the recipient. OSO-907.';--> statement-breakpoint

REVOKE ALL ON FUNCTION app_set_reaction_notification_emoji(bigint, bigint, text) FROM PUBLIC;--> statement-breakpoint

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'theta_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION app_set_reaction_notification_emoji(bigint, bigint, text) TO theta_app';
  END IF;
END $$;--> statement-breakpoint
