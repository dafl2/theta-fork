-- ===========================================================================
-- WHO HAS ALREADY BEEN TOLD ABOUT THIS POST — OSO-788
--
-- An edit that names somebody new tells them (`notifyMentionsAdded`). Diffing
-- the old text against the new is not enough: drop `@bob` in one edit and put
-- him back in the next, and he is "new" twice. The rule is instead "nobody
-- already mentioned or replied to about this post" — the two types a create
-- decides between for a named person (1004 theta_group_mention, 1005
-- theta_reply) — which also covers the parent's author of an edited comment.
-- Any OTHER row (a follower's post_created, a co-comment, a moderator's queue
-- row) is a different event, and on create those people get the mention too.
--
-- `notifications` is owner-only for SELECT (drizzle/0004) and the edit runs as
-- the AUTHOR, so this is a SECURITY DEFINER read in the shape of 0048's:
--
--   * It answers only which of the GIVEN user ids hold a mention or reply row
--     with this `post_id`. No payload, no timestamp.
--   * It answers nothing unless the caller WROTE the post, so it cannot be
--     pointed at anybody else's post to learn who was notified about it.
-- ===========================================================================

CREATE OR REPLACE FUNCTION app_users_notified_about_post(
  p_post_id  bigint,
  p_user_ids bigint[]
)
RETURNS SETOF bigint
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT DISTINCT n.user_id
  FROM notifications n
  WHERE n.post_id = p_post_id
    AND n.notification_type IN (1004, 1005)
    AND n.user_id = ANY (p_user_ids)
    AND EXISTS (
      SELECT 1 FROM posts p
      WHERE p.id = p_post_id AND p.author_id = app_current_user_id()
    );
$$;--> statement-breakpoint

COMMENT ON FUNCTION app_users_notified_about_post(bigint, bigint[]) IS
  'Which of these users already hold a mention or reply about this post? Only for '
  'the post''s own author. SECURITY DEFINER because notifications are '
  'owner-only for SELECT. OSO-788.';--> statement-breakpoint

REVOKE ALL ON FUNCTION app_users_notified_about_post(bigint, bigint[]) FROM PUBLIC;--> statement-breakpoint

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'theta_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION app_users_notified_about_post(bigint, bigint[]) TO theta_app';
  END IF;
END $$;--> statement-breakpoint
