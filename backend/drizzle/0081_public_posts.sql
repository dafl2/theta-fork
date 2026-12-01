-- ===========================================================================
-- ONE PUBLIC POST IN A PRIVATE OR SKJULT GROUP — OSO-931
--
-- The author of a top-level post may make it readable by anyone holding its
-- link (`posts.is_public`), as long as the group allows it
-- (`groups.allow_public_posts`, on by default, an admin's switch). It is the
-- `events.is_private` precedent pointed the other way: a per-row flag that
-- widens the row past its group's rule.
--
-- WHAT IS WIDENED — the post row itself, its reactions (the counts are on the
-- card) and its polls. Its attachments follow through `post_attachments_all`,
-- whose subquery on `posts` is itself under these policies, and poll options
-- and votes follow `polls` the same way. Nothing else:
--
--   · NOT ITS COMMENTS. A comment is a post row with `parent_id` set, and the
--     arm requires `parent_id IS NULL` on the row it admits — a comment never
--     inherits its root's flag. Commenters wrote for members.
--   · NOT FOR WRITING. Every permissive policy added here is FOR SELECT.
--     `posts_all`, `reactions_all` and `polls_all` keep deciding every write.
--     Three older policies look their parent up through a subquery instead —
--     `post_attachments_all` (0001) on `posts`, `poll_options_all` and
--     `poll_votes_all` (0003) on `polls` — and a subquery runs under the
--     parent's SELECT policies, so the widening would have reached their
--     WRITES too: a non-member could insert a vote on a public post's poll as
--     far as the database is concerned. The RESTRICTIVE policies at the end
--     put each write back on the rule it had before this migration.
--
-- RLS IS THE BACKSTOP AND IS WIDER THAN THE APP ON PURPOSE. The app widens
-- exactly one read with the same rule (`publicPost` in src/db/visibility.ts):
-- the post at its own address, its link preview and its files. Every feed,
-- listing, search and count keeps the group rule in its own WHERE clause, so a
-- public post is reachable by link and promoted nowhere.
--
-- THE GROUP SETTING IS PART OF THE RULE, not a write fan-out: turning
-- `allow_public_posts` off makes every public post in the group members-only
-- again in the same instant, and turning it back on restores the authors'
-- choices. A public group's posts are visible anyway, so the flag is inert
-- there.
--
-- EXPAND-SAFE. Two added columns with defaults that change nothing, one new
-- function, three new permissive SELECT policies that admit no row until
-- somebody sets `is_public` — which only the new build can do.
-- ===========================================================================

ALTER TABLE posts ADD COLUMN IF NOT EXISTS is_public boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE groups ADD COLUMN IF NOT EXISTS allow_public_posts boolean DEFAULT true NOT NULL;--> statement-breakpoint

-- The one statement of the arm in SQL, shared by the three policies below.
-- SECURITY DEFINER, like `app_can_see_post`, so reading `posts` and `groups`
-- here does not recurse into the policies that call it.
CREATE OR REPLACE FUNCTION app_is_public_post(p_post_id bigint) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER PARALLEL SAFE
  SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM posts p
      JOIN groups g ON g.id = p.group_id
     WHERE p.id = p_post_id
       AND p.is_public
       AND p.parent_id IS NULL
       AND p.container_type = 'group'
       AND p.deleted_at IS NULL
       AND g.deleted_at IS NULL
       AND g.allow_public_posts
  )
$$;--> statement-breakpoint

-- `is_public AND` first: a column test that short-circuits for every row but
-- the handful that are public, so the function runs for those alone.
DROP POLICY IF EXISTS posts_public_select ON posts;--> statement-breakpoint
CREATE POLICY posts_public_select ON posts FOR SELECT
  USING (is_public AND app_is_public_post(id));--> statement-breakpoint

DROP POLICY IF EXISTS reactions_public_select ON reactions;--> statement-breakpoint
CREATE POLICY reactions_public_select ON reactions FOR SELECT
  USING (app_is_public_post(post_id));--> statement-breakpoint

DROP POLICY IF EXISTS polls_public_select ON polls;--> statement-breakpoint
CREATE POLICY polls_public_select ON polls FOR SELECT
  USING (app_is_public_post(post_id));
--> statement-breakpoint

-- The write backstop, restated per table as the rule it was before the
-- SELECT widening above: the parent post's group content
-- (`post_attachments_all` through `posts_all`) or `app_can_see_post`
-- (`poll_*_all` through `polls_all`). RESTRICTIVE, so it is ANDed with the
-- permissive policy; INSERT/UPDATE/DELETE only, so reads keep the widening.
DO $$
DECLARE
  rule record;
  cmd text;
BEGIN
  FOR rule IN SELECT * FROM (VALUES
    ('post_attachments',
     'EXISTS (SELECT 1 FROM posts p WHERE p.id = post_attachments.post_id AND app_can_see_group_content(p.group_id))'),
    ('poll_options',
     'EXISTS (SELECT 1 FROM polls pl WHERE pl.id = poll_options.poll_id AND app_can_see_post(pl.post_id))'),
    ('poll_votes',
     'EXISTS (SELECT 1 FROM polls pl WHERE pl.id = poll_votes.poll_id AND app_can_see_post(pl.post_id))')
  ) AS t(tbl, pred) LOOP
    FOREACH cmd IN ARRAY ARRAY['insert', 'update', 'delete'] LOOP
      EXECUTE format('DROP POLICY IF EXISTS %I ON %I', rule.tbl || '_' || cmd || '_members', rule.tbl);
      EXECUTE format(
        'CREATE POLICY %I ON %I AS RESTRICTIVE FOR %s %s',
        rule.tbl || '_' || cmd || '_members', rule.tbl, upper(cmd),
        CASE cmd
          WHEN 'insert' THEN format('WITH CHECK (%s)', rule.pred)
          WHEN 'update' THEN format('USING (%s) WITH CHECK (%s)', rule.pred, rule.pred)
          ELSE format('USING (%s)', rule.pred)
        END);
    END LOOP;
  END LOOP;
END
$$;
