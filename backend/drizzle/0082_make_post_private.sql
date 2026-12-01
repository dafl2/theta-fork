-- ===========================================================================
-- AN AUTHOR CAN ALWAYS TAKE THEIR OWN POST PRIVATE AGAIN — OSO-931, review H1
--
-- `POST /posts/{id}/make-private` wrote `is_public = false` with a plain
-- UPDATE, and an UPDATE runs under `posts_all` (drizzle/0011), whose USING is
-- `app_can_see_group_content(group_id)`. An author who has LEFT the group
-- fails it: the UPDATE matched no row, raised nothing, the route answered
-- 200 — and the post stayed public. Going private must never depend on
-- membership: the post is the author's words, readable by the world, and the
-- author is the one person who may withdraw that.
--
-- So it is a SECURITY DEFINER function that does exactly that and nothing
-- else: it clears ONE flag, on a TOP-LEVEL post, whose author is the caller.
-- It cannot make anything public, cannot touch another column, and answers
-- whether it found such a row — so the route can tell a no-op from a write.
-- ===========================================================================

CREATE OR REPLACE FUNCTION app_make_post_private(p_post_id bigint) RETURNS boolean
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
BEGIN
  UPDATE posts
     SET is_public = false
   WHERE id = p_post_id
     AND parent_id IS NULL
     AND author_id = app_current_user_id();
  RETURN FOUND;
END
$$;
