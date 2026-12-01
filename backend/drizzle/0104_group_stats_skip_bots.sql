-- ===========================================================================
-- A GROUP'S STATISTICS COUNT PEOPLE, NOT ITS BOT — OSO-886
-- ===========================================================================
--
-- 0074 (OSO-711) took group bots out of the `/admin` dashboard. The group
-- admin's own page (`/grupper/{slug}/statistik`) reads `app_group_stat_*`,
-- which still counted the bot's membership, posts and comments.
--
-- Each function is its latest definition (totals/sub_groups 0028 with 0076's
-- `g.slug` -> `g.id::text`, activity 0005) with only the bot filter added.
-- `NOT EXISTS` rather than a join because `posts.author_id` is nullable and an
-- erased author's post still counts. CREATE OR REPLACE of the same signatures
-- and return types, so the GRANTs survive. `app_group_stat_members` reads the
-- snapshots, whose job (src/data/notifications.ts) drops bots in the same
-- commit; past snapshot rows are left as they are.

CREATE OR REPLACE FUNCTION app_group_stat_totals(p_group_id bigint)
  RETURNS TABLE (
    is_parent boolean,
    group_count integer,
    current_members bigint,
    active_members bigint,
    post_count bigint,
    comment_count bigint
  )
  LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
DECLARE
  ids bigint[];
BEGIN
  PERFORM app_assert_group_admin(p_group_id);
  ids := app_group_stat_scope(p_group_id);

  RETURN QUERY
  SELECT
    NOT (ids = ARRAY[p_group_id]),
    coalesce(array_length(ids, 1), 0),
    (SELECT count(*)::bigint FROM memberships m JOIN users u ON u.id = m.user_id
      WHERE m.group_id = ANY (ids) AND m.status = 'active' AND NOT u.is_bot),
    (SELECT count(DISTINCT p.author_id)::bigint FROM posts p
       WHERE p.group_id = ANY (ids)
         AND p.deleted_at IS NULL
         AND p.created_at >= now() - interval '30 days'
         AND NOT EXISTS (SELECT 1 FROM users b WHERE b.id = p.author_id AND b.is_bot)),
    (SELECT count(*)::bigint FROM posts p
       WHERE p.group_id = ANY (ids) AND p.deleted_at IS NULL AND p.parent_id IS NULL
         AND NOT EXISTS (SELECT 1 FROM users b WHERE b.id = p.author_id AND b.is_bot)),
    (SELECT count(*)::bigint FROM posts p
       WHERE p.group_id = ANY (ids) AND p.deleted_at IS NULL AND p.parent_id IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM users b WHERE b.id = p.author_id AND b.is_bot));
END
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION app_group_stat_activity(p_group_id bigint)
  RETURNS TABLE (month date, post_count bigint, comment_count bigint)
  LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
DECLARE
  ids bigint[];
  first_month date;
BEGIN
  PERFORM app_assert_group_admin(p_group_id);
  ids := app_group_stat_scope(p_group_id);
  first_month := (date_trunc('month', now()) - interval '11 months')::date;

  RETURN QUERY
  SELECT m.month::date,
         count(p.id) FILTER (WHERE p.parent_id IS NULL)::bigint,
         count(p.id) FILTER (WHERE p.parent_id IS NOT NULL)::bigint
    FROM generate_series(first_month,
                         date_trunc('month', now())::date,
                         interval '1 month') AS m(month)
    LEFT JOIN posts p
      ON p.group_id = ANY (ids)
     AND p.deleted_at IS NULL
     AND date_trunc('month', p.created_at)::date = m.month::date
     AND NOT EXISTS (SELECT 1 FROM users b WHERE b.id = p.author_id AND b.is_bot)
   GROUP BY m.month
   ORDER BY m.month;
END
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION app_group_stat_sub_groups(p_group_id bigint)
  RETURNS TABLE (
    group_id bigint,
    name text,
    slug text,
    members bigint,
    post_count bigint
  )
  LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
DECLARE
  ids bigint[];
BEGIN
  PERFORM app_assert_group_admin(p_group_id);
  ids := app_group_stat_scope(p_group_id);

  RETURN QUERY
  SELECT g.id, g.name, g.id::text,
         (SELECT count(*)::bigint FROM memberships m JOIN users u ON u.id = m.user_id
           WHERE m.group_id = g.id AND m.status = 'active' AND NOT u.is_bot),
         (SELECT count(*)::bigint FROM posts p
           WHERE p.group_id = g.id AND p.deleted_at IS NULL AND p.parent_id IS NULL
             AND NOT EXISTS (SELECT 1 FROM users b WHERE b.id = p.author_id AND b.is_bot))
    FROM groups g
   WHERE g.id = ANY (ids)
   ORDER BY 4 DESC, g.id;
END
$$;--> statement-breakpoint

-- ===========================================================================
-- AND THE NUMBER ON THE GROUP COUNTS PEOPLE TOO
-- ===========================================================================
--
-- The third answer to the bot's place on the member page. 0045 took it out of
-- the list and the count; 0047 put both back, because a participant that
-- posts, answers and sits in the @-mention picker was missing from the page a
-- member checks to see who is in here. Both kept the list and the number from
-- one set; neither let the statistics above and the header agree. Now the
-- count is people, the member list leaves the bot out of its rows
-- (`GET /groups/{ref}/members` defaults to `bots=exclude`) and shows it in a
-- spot of its own above them, so it is still on the page and the number still
-- matches the list beneath it.
--
-- 0080's body (the simplified visibility check) with 0045's bot filter.
-- CREATE OR REPLACE of the same signature keeps the GRANT to `theta_app` and
-- the REVOKE from PUBLIC.

CREATE OR REPLACE FUNCTION app_group_member_count(p_group_id bigint)
  RETURNS integer
  LANGUAGE sql STABLE SECURITY DEFINER PARALLEL SAFE
  SET search_path = public, pg_temp
AS $$
  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM groups g
     WHERE g.id = p_group_id
       AND g.deleted_at IS NULL
  ) THEN (
    SELECT count(*)::int FROM memberships m
      JOIN users u ON u.id = m.user_id
     WHERE m.group_id = p_group_id
       AND m.status   = 'active'
       AND NOT u.is_bot
  ) ELSE 0 END
$$;--> statement-breakpoint

COMMENT ON FUNCTION app_group_member_count(bigint) IS
  'The live active-member count of a group, regardless of the viewer — the '
  'number on a private group''s shell (blocker F-3). SECURITY DEFINER because '
  'memberships_select hides the rows from a non-member and made the count 0. '
  'Counts people: a group bot is shown on the member page in a spot of its '
  'own, outside the list this number counts (0104, after 0045 and 0047).';
