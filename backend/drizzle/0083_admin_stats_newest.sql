-- ===========================================================================
-- THE ADMIN DASHBOARD SHOWS WHO AND WHAT IS NEW
-- ===========================================================================
--
-- "Mest aktive brugere" and "Mest aktive opslag" become "Nye brugere" and
-- "Nye grupper": the newest people and the newest groups, newest first. A
-- Skjult group (`secret_group`, 0080) is left out of the group list — it is
-- left out of every other listing too. A person is someone who signed up and
-- confirmed: no bots (0074), no invite placeholders (`staged`), no unconfirmed
-- sign-ups (`active`).
--
-- "Mest aktive grupper" keeps its function untouched: changing its row type
-- would break a statement the previous build has already prepared ("cached
-- plan must not change result type"). Its covers are joined on in
-- `adminTopGroups` instead.
--
-- EXPAND-SAFE: two new functions and nothing else. `app_admin_stat_top_users`
-- and `_top_posts` stay, because the API keeps `mostActiveUsers` and
-- `mostActivePosts` for one more deploy (OSO-939).
-- ===========================================================================

CREATE FUNCTION app_admin_stat_new_users(p_limit integer)
  RETURNS TABLE (
    id bigint,
    name text,
    avatar_upload_id bigint,
    created_at timestamptz
  )
  LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
BEGIN
  PERFORM app_assert_platform_admin();

  RETURN QUERY
  SELECT u.id, u.name, u.avatar_upload_id, u.created_at
    FROM users u
   WHERE u.deleted_at IS NULL
     AND u.active
     AND NOT u.staged
     AND NOT u.is_bot
   ORDER BY u.created_at DESC, u.id DESC
   LIMIT p_limit;
END
$$;--> statement-breakpoint

CREATE FUNCTION app_admin_stat_new_groups(p_limit integer)
  RETURNS TABLE (
    id bigint,
    name text,
    cover_image_id bigint,
    member_count bigint,
    created_at timestamptz
  )
  LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
BEGIN
  PERFORM app_assert_platform_admin();

  RETURN QUERY
  SELECT g.id, g.name, g.cover_image_id,
         (SELECT count(*)::bigint FROM memberships m JOIN users u ON u.id = m.user_id
           WHERE m.group_id = g.id AND m.status = 'active' AND NOT u.is_bot),
         g.created_at
    FROM groups g
   WHERE g.deleted_at IS NULL
     AND g.privacy_level <> 'secret_group'
   ORDER BY g.created_at DESC, g.id DESC
   LIMIT p_limit;
END
$$;--> statement-breakpoint

REVOKE EXECUTE ON FUNCTION app_admin_stat_new_users(integer) FROM PUBLIC;--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app_admin_stat_new_groups(integer) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_admin_stat_new_users(integer) TO theta_app;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_admin_stat_new_groups(integer) TO theta_app;
