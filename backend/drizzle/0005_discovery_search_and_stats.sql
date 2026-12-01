-- ===========================================================================
-- DISCOVERY: full-text search, the broadcast write path, and the two
-- AGGREGATE surfaces that legitimately have to look past a viewer's own
-- membership (group stats, platform admin stats).
--
-- Hand-written (drizzle-kit generate --custom): indexes on an expression,
-- policies and functions are not modelled by drizzle-kit, and it must not try
-- to "revert" them on the next generate. Idempotent, like 0001.
--
-- Owned by the discovery domain. It only ADDS: no existing object is altered
-- or dropped, so it merges with any other domain's migration.
-- ===========================================================================

-- --- 1. Full-text search over post bodies -----------------------------------
--
-- The old search was `posts.raw ILIKE '%term%'` over every post in every
-- visible category (search_controller.rb:36). That is a sequential scan with a
-- non-sargable predicate — it was already the slowest endpoint in the app and
-- it gets linearly worse with the corpus.
--
-- A GIN index over `to_tsvector('danish', body_raw)` answers the same question
-- from an index. `danish` is a real Postgres text-search configuration
-- (snowball stemmer + Danish stop words), so "nabofællesskaber" and
-- "nabofællesskab" are the same lexeme, which ILIKE could never do.
--
-- The predicate list is the SAME one src/data/discovery.ts uses, or the
-- planner cannot use the partial index: not deleted, not hidden, top-level.
-- Search returns POSTS, not comments — matching the old behaviour, which
-- joined `posts.post_number = 1` only.
--
-- The two-argument to_tsvector with a CONSTANT config is IMMUTABLE, which is
-- what makes it indexable; the one-argument form (which reads
-- default_text_search_config) is not.
CREATE INDEX IF NOT EXISTS posts_search_danish_idx
  ON posts USING gin (to_tsvector('danish', body_raw))
  WHERE deleted_at IS NULL AND hidden_at IS NULL AND parent_id IS NULL;--> statement-breakpoint

-- Group-name search stays a case-insensitive substring match: it runs over a
-- few thousand short names, users type fragments of a name rather than
-- sentences, and stemming a proper noun ("Grønne Nabofællesskaber") is not
-- what anyone wants. This index makes the common prefix case an index scan;
-- an infix match still falls back to a scan of a small table.
CREATE INDEX IF NOT EXISTS groups_name_lower_idx
  ON groups (lower(name))
  WHERE deleted_at IS NULL;--> statement-breakpoint

-- --- 2. The broadcast write path --------------------------------------------
--
-- A mass-post fans one message from a PARENT group out into its sub-groups.
-- The author is an admin of the parent, and `app_is_group_admin()` already
-- encodes that inheritance (0001, and Theta::GroupAccess#parent_admin? before
-- it) — but the parent's admin is not necessarily a MEMBER of every
-- sub-group, and `posts_all`'s WITH CHECK asks for membership.
--
-- Without this the fan-out silently produces zero posts in every private
-- sub-group. The policy is deliberately as narrow as the feature: a
-- group-contained post that carries a broadcast_id, written by an admin of
-- that group or of its parent. Permissive policies are OR'd, so this widens
-- INSERT only, and only for those rows.
DROP POLICY IF EXISTS posts_broadcast_insert ON posts;--> statement-breakpoint
CREATE POLICY posts_broadcast_insert ON posts FOR INSERT
  WITH CHECK (
    container_type = 'group'
    AND broadcast_id IS NOT NULL
    AND app_is_group_admin(group_id)
  );--> statement-breakpoint

-- --- 3. Aggregates that must see past the viewer's memberships --------------
--
-- Two surfaces in the contract are STATISTICS ABOUT CONTENT THE VIEWER MAY NOT
-- READ, and both are load-bearing product features:
--
--   * GET /theta/groups/:id/stats — an admin of a parent group sees post and
--     comment counts across the whole network of sub-groups. They are usually
--     not a member of all of them.
--   * GET /theta/admin/stats — the platform admin dashboard counts everything
--     on the platform.
--
-- Under RLS, a plain query returns the viewer's slice, so both would silently
-- under-count — the worst possible failure for a dashboard, because it looks
-- like an answer. The alternatives were a blanket "staff sees all posts"
-- policy (far too wide: it would change every read path in the service) or
-- handing the route the BYPASSRLS connection (an escape hatch with no guard
-- at all).
--
-- These functions are the narrow version: SECURITY DEFINER, so they are not
-- filtered, and each one ASSERTS THE CALLER'S RIGHT IN SQL as its first act.
-- They return counts and, for the dashboard, short excerpts — never a post
-- body, never a private group's membership list. The guard cannot be
-- forgotten by a caller because it is inside the function.

CREATE OR REPLACE FUNCTION app_is_platform_admin() RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER PARALLEL SAFE
  SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM users u
    WHERE u.id = app_current_user_id()
      AND u.deleted_at IS NULL
      AND u.admin
  )
$$;--> statement-breakpoint

COMMENT ON FUNCTION app_is_platform_admin() IS
  'Platform staff with the admin flag. NOT a group role, and NOT users.moderator.';--> statement-breakpoint

-- The groups one set of statistics covers: a top-level group that has
-- sub-groups reports on the NETWORK (the parent itself holds no posts);
-- anything else reports on itself. Mirrors GroupStatsController#scope_category_ids.
CREATE OR REPLACE FUNCTION app_group_stat_scope(p_group_id bigint) RETURNS bigint[]
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN (SELECT g.parent_id FROM groups g WHERE g.id = p_group_id) IS NULL
     AND EXISTS (SELECT 1 FROM groups c WHERE c.parent_id = p_group_id AND c.deleted_at IS NULL)
    THEN (SELECT array_agg(c.id ORDER BY c.id) FROM groups c
           WHERE c.parent_id = p_group_id AND c.deleted_at IS NULL)
    ELSE ARRAY[p_group_id]
  END
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION app_assert_group_admin(p_group_id bigint) RETURNS void
  LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT (app_is_group_admin(p_group_id) OR app_is_platform_admin()) THEN
    -- 42501 = insufficient_privilege. The route maps it to 403; it never
    -- reaches the client as a 500.
    RAISE EXCEPTION 'app_assert_group_admin: not a group admin'
      USING ERRCODE = '42501';
  END IF;
END
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION app_assert_platform_admin() RETURNS void
  LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT app_is_platform_admin() THEN
    RAISE EXCEPTION 'app_assert_platform_admin: not a platform admin'
      USING ERRCODE = '42501';
  END IF;
END
$$;--> statement-breakpoint

-- How many posts a fan-out has produced, for the massepost page's progress
-- poll. Definer for the same reason the WRITE is: the posts land in
-- sub-groups the parent's admin is not a member of, so a `count(*)` filtered
-- by RLS would report 1 of 2 forever and the progress bar would never finish.
-- The guard is the same one that authorised the broadcast in the first place.
CREATE OR REPLACE FUNCTION app_broadcast_created_count(p_broadcast_id bigint)
  RETURNS bigint
  LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
DECLARE
  parent bigint;
BEGIN
  SELECT b.parent_group_id INTO parent FROM broadcasts b WHERE b.id = p_broadcast_id;
  IF parent IS NULL THEN
    RETURN 0;
  END IF;
  PERFORM app_assert_group_admin(parent);

  RETURN (SELECT count(*) FROM posts p
           WHERE p.broadcast_id = p_broadcast_id AND p.deleted_at IS NULL);
END
$$;--> statement-breakpoint

-- GET /theta/groups/:id/stats — the header and the four totals, in one row.
-- `current_members` prefers the imported Facebook count where one exists
-- (that is the meaningful community size for an imported group) and falls
-- back to live active membership, exactly as source_member_total did.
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
    (SELECT coalesce(sum(
       coalesce(g.fb_member_count,
                (SELECT count(*) FROM memberships m
                  WHERE m.group_id = g.id AND m.status = 'active'))
     ), 0)::bigint
       FROM groups g WHERE g.id = ANY (ids)),
    (SELECT count(DISTINCT p.author_id)::bigint FROM posts p
       WHERE p.group_id = ANY (ids)
         AND p.deleted_at IS NULL
         AND p.created_at >= now() - interval '30 days'),
    (SELECT count(*)::bigint FROM posts p
       WHERE p.group_id = ANY (ids) AND p.deleted_at IS NULL AND p.parent_id IS NULL),
    (SELECT count(*)::bigint FROM posts p
       WHERE p.group_id = ANY (ids) AND p.deleted_at IS NULL AND p.parent_id IS NOT NULL);
END
$$;--> statement-breakpoint

-- The member-count series. Snapshots are summed across the scope and across
-- sources (`import` is the historical Facebook series, `live` the monthly
-- on-platform capture) — the chart is one line.
CREATE OR REPLACE FUNCTION app_group_stat_members(p_group_id bigint)
  RETURNS TABLE (captured_on date, members bigint)
  LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
DECLARE
  ids bigint[];
BEGIN
  PERFORM app_assert_group_admin(p_group_id);
  ids := app_group_stat_scope(p_group_id);

  RETURN QUERY
  SELECT s.captured_on, sum(s.members)::bigint
    FROM group_stat_snapshots s
   WHERE s.group_id = ANY (ids)
   GROUP BY s.captured_on
   ORDER BY s.captured_on;
END
$$;--> statement-breakpoint

-- Twelve month buckets ending with the current month, zero-filled. The
-- generate_series is what guarantees a month with no activity is a 0 rather
-- than a gap the chart would interpolate across.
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
   GROUP BY m.month
   ORDER BY m.month;
END
$$;--> statement-breakpoint

-- The per-sub-group breakdown a parent group's admin sees.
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
  SELECT g.id, g.name, g.slug,
         coalesce(g.fb_member_count,
                  (SELECT count(*)::int FROM memberships m
                    WHERE m.group_id = g.id AND m.status = 'active'))::bigint,
         (SELECT count(*)::bigint FROM posts p
           WHERE p.group_id = g.id AND p.deleted_at IS NULL AND p.parent_id IS NULL)
    FROM groups g
   WHERE g.id = ANY (ids)
   ORDER BY 4 DESC, g.id;
END
$$;--> statement-breakpoint

-- GET /theta/admin/stats ------------------------------------------------------

CREATE OR REPLACE FUNCTION app_admin_stat_totals()
  RETURNS TABLE (
    user_count bigint,
    group_count bigint,
    post_count bigint,
    comment_count bigint,
    event_count bigint,
    membership_count bigint
  )
  LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
BEGIN
  PERFORM app_assert_platform_admin();

  RETURN QUERY
  SELECT
    (SELECT count(*)::bigint FROM users WHERE deleted_at IS NULL),
    (SELECT count(*)::bigint FROM groups WHERE deleted_at IS NULL),
    (SELECT count(*)::bigint FROM posts
      WHERE deleted_at IS NULL AND parent_id IS NULL AND container_type <> 'conversation'),
    (SELECT count(*)::bigint FROM posts
      WHERE deleted_at IS NULL AND parent_id IS NOT NULL AND container_type <> 'conversation'),
    (SELECT count(*)::bigint FROM events),
    (SELECT count(*)::bigint FROM memberships WHERE status = 'active');
END
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION app_admin_stat_activity(p_days integer)
  RETURNS TABLE (
    day date,
    user_count bigint,
    post_count bigint,
    comment_count bigint,
    event_count bigint
  )
  LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
DECLARE
  first_day date;
BEGIN
  PERFORM app_assert_platform_admin();
  first_day := (now() - make_interval(days => p_days))::date;

  RETURN QUERY
  SELECT d.day::date,
         (SELECT count(*)::bigint FROM users u
           WHERE u.deleted_at IS NULL AND u.created_at::date = d.day::date),
         (SELECT count(*)::bigint FROM posts p
           WHERE p.deleted_at IS NULL AND p.parent_id IS NULL
             AND p.container_type <> 'conversation' AND p.created_at::date = d.day::date),
         (SELECT count(*)::bigint FROM posts p
           WHERE p.deleted_at IS NULL AND p.parent_id IS NOT NULL
             AND p.container_type <> 'conversation' AND p.created_at::date = d.day::date),
         (SELECT count(*)::bigint FROM events e WHERE e.created_at::date = d.day::date)
    FROM generate_series(first_day, current_date, interval '1 day') AS d(day)
   ORDER BY d.day;
END
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION app_admin_stat_top_users(p_days integer, p_limit integer)
  RETURNS TABLE (
    id bigint,
    username text,
    name text,
    avatar_upload_id bigint,
    post_count bigint
  )
  LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
BEGIN
  PERFORM app_assert_platform_admin();

  RETURN QUERY
  SELECT u.id, u.username, u.name, u.avatar_upload_id, count(p.id)::bigint AS n
    FROM posts p
    JOIN users u ON u.id = p.author_id
   WHERE p.deleted_at IS NULL
     AND p.container_type <> 'conversation'
     AND p.created_at >= now() - make_interval(days => p_days)
   GROUP BY u.id, u.username, u.name, u.avatar_upload_id
   ORDER BY n DESC, u.id
   LIMIT p_limit;
END
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION app_admin_stat_top_groups(p_days integer, p_limit integer)
  RETURNS TABLE (
    id bigint,
    name text,
    slug text,
    member_count bigint,
    post_count bigint
  )
  LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
BEGIN
  PERFORM app_assert_platform_admin();

  RETURN QUERY
  SELECT g.id, g.name, g.slug,
         (SELECT count(*)::bigint FROM memberships m
           WHERE m.group_id = g.id AND m.status = 'active'),
         count(p.id)::bigint AS n
    FROM posts p
    JOIN groups g ON g.id = p.group_id AND g.deleted_at IS NULL
   WHERE p.deleted_at IS NULL
     AND p.parent_id IS NULL
     AND p.created_at >= now() - make_interval(days => p_days)
   GROUP BY g.id, g.name, g.slug
   ORDER BY n DESC, g.id
   LIMIT p_limit;
END
$$;--> statement-breakpoint

-- The dashboard's "most engaging posts". `excerpt` is the START OF THE BODY,
-- never a title: titles were machine-generated UUIDs in the old system and are
-- NULL for almost every post in this one.
CREATE OR REPLACE FUNCTION app_admin_stat_top_posts(p_days integer, p_limit integer)
  RETURNS TABLE (
    id bigint,
    excerpt text,
    group_slug text,
    group_name text,
    comment_count bigint,
    reaction_count bigint
  )
  LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
BEGIN
  PERFORM app_assert_platform_admin();

  RETURN QUERY
  SELECT p.id,
         left(regexp_replace(p.body_raw, '\s+', ' ', 'g'), 80),
         g.slug,
         g.name,
         c.comments,
         r.reactions
    FROM posts p
    JOIN groups g ON g.id = p.group_id AND g.deleted_at IS NULL
    CROSS JOIN LATERAL (
      SELECT count(*)::bigint AS comments FROM posts child
       WHERE child.parent_id = p.id AND child.deleted_at IS NULL
    ) c
    CROSS JOIN LATERAL (
      SELECT count(*)::bigint AS reactions FROM reactions rr WHERE rr.post_id = p.id
    ) r
   WHERE p.deleted_at IS NULL
     AND p.parent_id IS NULL
     AND p.created_at >= now() - make_interval(days => p_days)
   ORDER BY (c.comments + r.reactions) DESC, p.id DESC
   LIMIT p_limit;
END
$$;--> statement-breakpoint

-- The app role executes them; the guard inside each one is what decides.
GRANT EXECUTE ON FUNCTION app_is_platform_admin() TO theta_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_group_stat_scope(bigint) TO theta_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_assert_group_admin(bigint) TO theta_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_assert_platform_admin() TO theta_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_broadcast_created_count(bigint) TO theta_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_group_stat_totals(bigint) TO theta_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_group_stat_members(bigint) TO theta_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_group_stat_activity(bigint) TO theta_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_group_stat_sub_groups(bigint) TO theta_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_admin_stat_totals() TO theta_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_admin_stat_activity(integer) TO theta_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_admin_stat_top_users(integer, integer) TO theta_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_admin_stat_top_groups(integer, integer) TO theta_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_admin_stat_top_posts(integer, integer) TO theta_app;
