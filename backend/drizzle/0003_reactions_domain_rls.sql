-- ===========================================================================
-- ROW-LEVEL SECURITY FOR THE REACTIONS DOMAIN
--
-- Hand-written (`--custom`) and idempotent, for the same reason
-- 0001_rls_and_invariants.sql is: drizzle-kit does not model policies and must
-- never try to revert them.
--
-- WHY THIS EXISTS. 0001 switched RLS on for `groups`, `posts`,
-- `post_attachments`, `conversations` and `messages` — the tables the port
-- brief names. `reactions`, `polls`, `poll_options`, `poll_votes` and
-- `custom_emojis` hang off those, so a repository that joins through `posts`
-- is already filtered — but a repository that forgets is NOT, and every one of
-- these tables carries something worth hiding:
--
--   * `reactions.user_id`  names a member of the group the post is in.
--     A private group's membership is exactly what PR #107 leaked.
--   * `poll_votes.user_id` is how somebody voted, on a poll whose author may
--     have chosen "anonym" precisely so that is not visible.
--   * `custom_emojis`      is a private group's own content.
--
-- RLS is the backstop, not the mechanism: `src/data/reactions.ts` applies the
-- predicate from `src/db/visibility.ts` on every read regardless, because that
-- is what the planner pushes into an index. This is what saves us the day
-- somebody writes a query that does not.
--
-- WRITE POLICIES ARE COARSE, deliberately and consistently with 0001: they
-- stop a write crossing a privacy boundary. They do not decide authorship,
-- who may add a group's emoji, or whether a poll is still open — those stay in
-- the service layer where they can produce a 403 with a message.
-- ===========================================================================

-- --- The post predicate, as a function -------------------------------------
-- SECURITY DEFINER with a pinned search_path, exactly like the helpers in
-- 0001: a policy that had to read `posts` through an INVOKER function would
-- re-enter the `posts` policy on every row.

CREATE OR REPLACE FUNCTION app_can_see_post(p_post_id bigint) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER PARALLEL SAFE
  SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM posts p
    WHERE p.id = p_post_id
      AND p.deleted_at IS NULL
      AND CASE WHEN p.container_type = 'conversation'
            THEN app_is_participant(p.container_id)
            ELSE app_can_see_group_content(p.group_id)
          END
  )
$$;--> statement-breakpoint

COMMENT ON FUNCTION app_can_see_post(bigint) IS
  'May the current viewer see this post? The same rule as the posts policy, reusable by everything that hangs off a post.';--> statement-breakpoint

-- --- reactions --------------------------------------------------------------

ALTER TABLE reactions ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE reactions FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS reactions_all ON reactions;--> statement-breakpoint
CREATE POLICY reactions_all ON reactions FOR ALL
  USING (app_can_see_post(post_id))
  WITH CHECK (app_can_see_post(post_id));--> statement-breakpoint

-- --- polls ------------------------------------------------------------------

ALTER TABLE polls ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE polls FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS polls_all ON polls;--> statement-breakpoint
CREATE POLICY polls_all ON polls FOR ALL
  USING (app_can_see_post(post_id))
  WITH CHECK (app_can_see_post(post_id));--> statement-breakpoint

ALTER TABLE poll_options ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE poll_options FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS poll_options_all ON poll_options;--> statement-breakpoint
CREATE POLICY poll_options_all ON poll_options FOR ALL
  USING (EXISTS (SELECT 1 FROM polls p WHERE p.id = poll_id))
  WITH CHECK (EXISTS (SELECT 1 FROM polls p WHERE p.id = poll_id));--> statement-breakpoint

-- `poll_votes` reaches its post through `polls`, which is itself filtered by
-- the policy above — so the EXISTS is the whole check.
ALTER TABLE poll_votes ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE poll_votes FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS poll_votes_all ON poll_votes;--> statement-breakpoint
CREATE POLICY poll_votes_all ON poll_votes FOR ALL
  USING (EXISTS (SELECT 1 FROM polls p WHERE p.id = poll_id))
  WITH CHECK (EXISTS (SELECT 1 FROM polls p WHERE p.id = poll_id));--> statement-breakpoint

-- --- custom emoji -----------------------------------------------------------
-- Group CONTENT, not the group shell: a private group's emoji are no more
-- visible to a non-member than its posts are.

ALTER TABLE custom_emojis ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE custom_emojis FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS custom_emojis_all ON custom_emojis;--> statement-breakpoint
CREATE POLICY custom_emojis_all ON custom_emojis FOR ALL
  USING (app_can_see_group_content(group_id))
  WITH CHECK (app_can_see_group_content(group_id));--> statement-breakpoint

-- --- the picker's frequently-used row ---------------------------------------
-- Strictly the viewer's own rows. It is a record of what one person reacts
-- with; nobody else has any business reading it.

ALTER TABLE user_emoji_frequencies ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE user_emoji_frequencies FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS user_emoji_frequencies_all ON user_emoji_frequencies;--> statement-breakpoint
CREATE POLICY user_emoji_frequencies_all ON user_emoji_frequencies FOR ALL
  USING (user_id = app_current_user_id())
  WITH CHECK (user_id = app_current_user_id());
