-- ===========================================================================
-- `username` LEAVES THE DATABASE — ruling O-22
-- ===========================================================================
--
-- O-21 took the column off the `/api/v1` wire. O-22 ruled that a hidden
-- identifier nobody can see and that still SIGNS YOU IN is worse than either
-- keeping it or removing it, and removed it from the behaviour: login is
-- email-only, `GET /users?q=` searches `name` only, and that search's cursor
-- re-keyed from `(rank, username_lower, id)` to `(rank, lower(name), id)`.
--
-- The column itself could not go with them. It is `NOT NULL`, so signup had to
-- keep minting a value for it (`generateOpaqueUsername`, a random 16-digit
-- string), and the `/theta/*` serializers still emitted it to the screens the
-- app was actually on. Step 4 of the port deleted `/theta/*` (cc6a7bf), which
-- removes both reasons at once, so the column goes here.
--
-- AFTER THIS MIGRATION THE IDENTITY MODEL IS, IN FULL:
--
--   users.id     sequential bigint   THE identifier. On the wire, in every path.
--   users.name   free text, changeable, NOT unique   the only human label
--   users.email  text, unique        the only login credential
--
-- Nothing else. No handle, no slug, no second id.
--
-- ---------------------------------------------------------------------------
-- WHAT WAS KEYED ON IT, MEASURED RATHER THAN ASSUMED
-- ---------------------------------------------------------------------------
-- `\d users` on the port database, plus a `pg_depend` walk against both
-- attributes and a `pg_policies` / `pg_proc` scan for the names:
--
--   users_username_lower_key   the unique index. Dropped by the column drop;
--                              named here anyway so the intent is in the file.
--   app_admin_stat_top_users   a SECURITY DEFINER function whose RETURNS TABLE
--                              names `username`. THE ONE NON-OBVIOUS ONE — see
--                              below.
--
-- and nothing else: no policy predicate, no trigger, no view or matview, no
-- generated column, no CHECK constraint and no foreign key mentions either
-- attribute. `username_lower`'s only dependent is its own index.
--
-- ---------------------------------------------------------------------------
-- WHY THE STATS FUNCTION IS DROPPED AND RECREATED RATHER THAN REPLACED
-- ---------------------------------------------------------------------------
-- `app_admin_stat_top_users` (drizzle/0005, last replaced in 0011) selects
-- `u.username` and declares it in its RETURNS TABLE. A plpgsql body is not a
-- `pg_depend` edge, so `ALTER TABLE … DROP COLUMN` would SUCCEED and leave the
-- function to fail at call time — the admin dashboard's "top users" panel
-- returning 500 with nothing in this migration to point at. And the return
-- type cannot be changed by `CREATE OR REPLACE`, so the only correct order is
-- DROP FUNCTION, drop the columns, CREATE FUNCTION with the new signature.
--
-- The caller (`data/discovery.ts#adminTopUsers`) and the admin serializer lose
-- the field in the same commit; the panel already rendered `name` and used the
-- handle for nothing.
-- ---------------------------------------------------------------------------

DROP FUNCTION IF EXISTS app_admin_stat_top_users(integer, integer);--> statement-breakpoint

DROP INDEX IF EXISTS users_username_lower_key;--> statement-breakpoint

ALTER TABLE users DROP COLUMN IF EXISTS username_lower;--> statement-breakpoint
ALTER TABLE users DROP COLUMN IF EXISTS username;--> statement-breakpoint

-- Recreated verbatim minus the handle. `SECURITY DEFINER` + the pinned
-- `search_path` + the `app_assert_platform_admin()` preamble are the whole
-- security contract of this function and are unchanged; see drizzle/0005.
CREATE FUNCTION app_admin_stat_top_users(p_days integer, p_limit integer)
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
     AND p.created_at >= now() - make_interval(days => p_days)
   GROUP BY u.id, u.name, u.avatar_upload_id
   ORDER BY n DESC, u.id
   LIMIT p_limit;
END
$$;--> statement-breakpoint

GRANT EXECUTE ON FUNCTION app_admin_stat_top_users(integer, integer) TO theta_app;
