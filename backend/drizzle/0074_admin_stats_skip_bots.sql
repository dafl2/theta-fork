-- ===========================================================================
-- THE ADMIN DASHBOARD COUNTS PEOPLE, NOT GROUP BOTS — OSO-711
-- ===========================================================================
--
-- A group bot is a real `users` row (`is_bot`) with a real membership, and
-- its answers are real posts and comments (0041). 0045 took bots out of the
-- member count; the `/admin/stats` functions still counted them, so every
-- bot reply inflated "Kommentarer" and the activity chart, and a busy bot
-- could top "mest aktive".
--
-- Each function is its latest definition (totals/activity 0011, top_users
-- 0023, top_groups 0005, top_posts 0019) with only the bot filter added.
-- `NOT EXISTS` rather than a join because `posts.author_id` is nullable and
-- an erased author's post still counts. CREATE OR REPLACE of the same
-- signatures, so the GRANTs survive. Events are left alone: a bot proposes
-- an event, a person creates it.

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
    (SELECT count(*)::bigint FROM users WHERE deleted_at IS NULL AND NOT is_bot),
    (SELECT count(*)::bigint FROM groups WHERE deleted_at IS NULL),
    (SELECT count(*)::bigint FROM posts p
      WHERE p.deleted_at IS NULL AND p.parent_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM users b WHERE b.id = p.author_id AND b.is_bot)),
    (SELECT count(*)::bigint FROM posts p
      WHERE p.deleted_at IS NULL AND p.parent_id IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM users b WHERE b.id = p.author_id AND b.is_bot)),
    (SELECT count(*)::bigint FROM events),
    (SELECT count(*)::bigint FROM memberships m JOIN users u ON u.id = m.user_id
      WHERE m.status = 'active' AND NOT u.is_bot);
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
           WHERE u.deleted_at IS NULL AND NOT u.is_bot
             AND u.created_at::date = d.day::date),
         (SELECT count(*)::bigint FROM posts p
           WHERE p.deleted_at IS NULL AND p.parent_id IS NULL
             AND p.created_at::date = d.day::date
             AND NOT EXISTS (SELECT 1 FROM users b WHERE b.id = p.author_id AND b.is_bot)),
         (SELECT count(*)::bigint FROM posts p
           WHERE p.deleted_at IS NULL AND p.parent_id IS NOT NULL
             AND p.created_at::date = d.day::date
             AND NOT EXISTS (SELECT 1 FROM users b WHERE b.id = p.author_id AND b.is_bot)),
         (SELECT count(*)::bigint FROM events e WHERE e.created_at::date = d.day::date)
    FROM generate_series(first_day, current_date, interval '1 day') AS d(day)
   ORDER BY d.day;
END
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION app_admin_stat_top_users(p_days integer, p_limit integer)
  RETURNS TABLE (
    id bigint,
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
  SELECT u.id, u.name, u.avatar_upload_id, count(p.id)::bigint AS n
    FROM posts p
    JOIN users u ON u.id = p.author_id
   WHERE p.deleted_at IS NULL
     AND NOT u.is_bot
     AND p.created_at >= now() - make_interval(days => p_days)
   GROUP BY u.id, u.name, u.avatar_upload_id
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
         (SELECT count(*)::bigint FROM memberships m JOIN users u ON u.id = m.user_id
           WHERE m.group_id = g.id AND m.status = 'active' AND NOT u.is_bot),
         count(p.id)::bigint AS n
    FROM posts p
    JOIN groups g ON g.id = p.group_id AND g.deleted_at IS NULL
   WHERE p.deleted_at IS NULL
     AND p.parent_id IS NULL
     AND p.created_at >= now() - make_interval(days => p_days)
     AND NOT EXISTS (SELECT 1 FROM users b WHERE b.id = p.author_id AND b.is_bot)
   GROUP BY g.id, g.name, g.slug
   ORDER BY n DESC, g.id
   LIMIT p_limit;
END
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION app_admin_stat_top_posts(p_days integer, p_limit integer)
  RETURNS TABLE (
    id bigint,
    excerpt text,
    group_id bigint,
    group_slug text,
    group_name text,
    comment_count bigint,
    reaction_count bigint
  )
  LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $fn$
BEGIN
  PERFORM app_assert_platform_admin();

  RETURN QUERY
  SELECT p.id,
         left(regexp_replace(p.body_raw, '\s+', ' ', 'g'), 80),
         g.id,
         g.slug,
         g.name,
         c.comments,
         r.reactions
    FROM posts p
    JOIN groups g ON g.id = p.group_id AND g.deleted_at IS NULL
    CROSS JOIN LATERAL (
      SELECT count(*)::bigint AS comments FROM posts child
       WHERE child.parent_id = p.id AND child.deleted_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM users b WHERE b.id = child.author_id AND b.is_bot)
    ) c
    CROSS JOIN LATERAL (
      SELECT count(*)::bigint AS reactions FROM reactions rr WHERE rr.post_id = p.id
    ) r
   WHERE p.deleted_at IS NULL
     AND p.parent_id IS NULL
     AND p.created_at >= now() - make_interval(days => p_days)
     AND NOT EXISTS (SELECT 1 FROM users b WHERE b.id = p.author_id AND b.is_bot)
   ORDER BY (c.comments + r.reactions) DESC, p.id DESC
   LIMIT p_limit;
END
$fn$;
