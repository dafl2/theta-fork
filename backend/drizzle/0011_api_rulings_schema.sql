-- ===========================================================================
-- THE FOUR SCHEMA RULINGS FROM theta-internal/port/api-design/20-SPEC.md §6.1 (items
-- 9, 10, 11), decided 2026-08-18. All four are here because they are one
-- change: three of them are consequences of the first.
-- ===========================================================================
--
--  9. DROP 'conversation' FROM `post_container`.
--     DMs went to the dedicated `messages` table
--     (src/db/schema/conversations.ts), so nothing has ever written a
--     conversation-contained post. Verified on the migrated corpus in
--     `theta_port` before this migration was written: 7,435 posts, ALL
--     container_type = 'group', zero 'conversation', zero 'event'.
--     `event` STAYS — src/data/events.ts:887 writes event-contained posts;
--     the schema map's "declared but unused" claim held for only one of the
--     two values.
--
-- 10. `posts.group_id` BECOMES NOT NULL, and the biconditional CHECK
--     `(container_type = 'conversation') = (group_id IS NULL)` is dropped with
--     the enum value that made it expressible. Verified first: 0 of 7,435 rows
--     have a NULL group_id. The visibility predicate's spine stops being
--     nullable.
--
-- 11. DROP `uploads.secure`. The media endpoint landed and deliberately does
--     not read it — the tier is DERIVED per request, which is what makes the
--     endpoint store-agnostic. `false` on every migrated row.
--     A column nothing enforces will eventually be assumed authoritative.
--> statement-breakpoint

-- --- 1. Make way -----------------------------------------------------------
-- A policy that names a column pins its type, so `posts_all` comes off first
-- and goes back on at the end without its conversation arm. The two CHECKs
-- come off for the same reason.
DROP POLICY IF EXISTS posts_all ON posts;--> statement-breakpoint
DROP POLICY IF EXISTS posts_broadcast_insert ON posts;--> statement-breakpoint
ALTER TABLE posts DROP CONSTRAINT IF EXISTS posts_group_id_presence;--> statement-breakpoint
ALTER TABLE posts DROP CONSTRAINT IF EXISTS posts_group_container_matches;--> statement-breakpoint
-- `UPDATE OF container_type` in the trigger definition pins the column type
-- too. Same story: off now, back on in step 5.
DROP TRIGGER IF EXISTS posts_enforce_container_trg ON posts;--> statement-breakpoint
-- 0007's three partial feed indexes carry `container_type = 'group'` in their
-- predicate as a Const of the OLD enum type, and Postgres rebuilds them by
-- comparing that Const to the NEW column type — "operator does not exist:
-- post_container = post_container_dropped". They are dropped and recreated
-- verbatim in step 4.
DROP INDEX IF EXISTS posts_feed_group_created_idx;--> statement-breakpoint
DROP INDEX IF EXISTS posts_feed_group_pinned_created_idx;--> statement-breakpoint
DROP INDEX IF EXISTS posts_feed_group_pinned_bumped_idx;--> statement-breakpoint
DROP INDEX IF EXISTS posts_container_idx;--> statement-breakpoint

-- --- 2. Ruling 10: group_id is not optional --------------------------------
-- This will fail loudly on any database that does hold a NULL, which is the
-- correct outcome: the rows would have to be looked at, not destroyed.
ALTER TABLE posts ALTER COLUMN group_id SET NOT NULL;--> statement-breakpoint

-- --- 3. Ruling 9: the enum loses a label -----------------------------------
-- Postgres has no ALTER TYPE ... DROP VALUE, so the type is replaced. The USING
-- cast goes through text and would raise on any surviving 'conversation' row —
-- again, loudly, rather than silently.
ALTER TYPE post_container RENAME TO post_container_dropped;--> statement-breakpoint
CREATE TYPE post_container AS ENUM ('group', 'event');--> statement-breakpoint
ALTER TABLE posts
  ALTER COLUMN container_type TYPE post_container
  USING container_type::text::post_container;--> statement-breakpoint
DROP TYPE post_container_dropped;--> statement-breakpoint

COMMENT ON TYPE post_container IS
  'What a post hangs off. DMs are the messages table, not posts — see spec §6.1 ruling 9.';--> statement-breakpoint

-- --- 4. Put back what step 1 took, minus the dead branch --------------------
ALTER TABLE posts ADD CONSTRAINT posts_group_container_matches
  CHECK (container_type <> 'group' OR container_id = group_id);--> statement-breakpoint

-- 0007's feed indexes and 0000's container index, verbatim.
CREATE INDEX IF NOT EXISTS posts_feed_group_created_idx
  ON posts (group_id, created_at DESC, id DESC)
  WHERE deleted_at IS NULL
    AND hidden_at IS NULL
    AND parent_id IS NULL
    AND container_type = 'group';--> statement-breakpoint
CREATE INDEX IF NOT EXISTS posts_feed_group_pinned_created_idx
  ON posts (group_id, (pinned_at IS NULL), created_at DESC, id DESC)
  WHERE deleted_at IS NULL
    AND hidden_at IS NULL
    AND parent_id IS NULL
    AND container_type = 'group';--> statement-breakpoint
CREATE INDEX IF NOT EXISTS posts_feed_group_pinned_bumped_idx
  ON posts (group_id, (pinned_at IS NULL), bumped_at DESC, id DESC)
  WHERE deleted_at IS NULL
    AND hidden_at IS NULL
    AND parent_id IS NULL
    AND container_type = 'group';--> statement-breakpoint
CREATE INDEX IF NOT EXISTS posts_container_idx
  ON posts (container_type, container_id, created_at)
  WHERE deleted_at IS NULL;--> statement-breakpoint

-- The conversation arm is gone: every post has a group, and the group is the
-- whole rule.
CREATE POLICY posts_all ON posts FOR ALL
  USING (app_can_see_group_content(group_id))
  WITH CHECK (app_can_see_group_content(group_id));--> statement-breakpoint

-- 0005's narrow INSERT widening for the mass-post fan-out, unchanged. It is
-- arguably redundant now that `app_can_see_group_content` has an
-- inherited-admin arm (0010) — a parent's admin passes `posts_all`'s WITH
-- CHECK on its own — but it is the policy that NAMES the feature, and deleting
-- a permission on the grounds that another one currently happens to cover it
-- is how the fan-out silently produced zero rows the first time.
CREATE POLICY posts_broadcast_insert ON posts FOR INSERT
  WITH CHECK (
    container_type = 'group'
    AND broadcast_id IS NOT NULL
    AND app_is_group_admin(group_id)
  );--> statement-breakpoint

-- --- 5. The functions that named the label ---------------------------------
-- A LANGUAGE sql/plpgsql body is stored as text and re-parsed at execution, so
-- these did not block the type swap — they would simply have raised
-- "invalid input value for enum" the next time they ran. Every one of them is
-- rewritten here.

/* 0001's container trigger. `conversation` cannot occur any more, and the
   check that the conversation existed goes with it. */
CREATE OR REPLACE FUNCTION posts_enforce_container() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.container_type = 'group' THEN
    IF NOT EXISTS (SELECT 1 FROM groups g WHERE g.id = NEW.container_id) THEN
      RAISE EXCEPTION 'post container group % does not exist', NEW.container_id
        USING ERRCODE = 'foreign_key_violation';
    END IF;
  ELSIF NEW.container_type = 'event' THEN
    IF NOT EXISTS (SELECT 1 FROM events e WHERE e.id = NEW.container_id) THEN
      RAISE EXCEPTION 'post container event % does not exist', NEW.container_id
        USING ERRCODE = 'foreign_key_violation';
    END IF;
    -- The denormalised group must be one the event actually appears in.
    IF NOT EXISTS (
      SELECT 1 FROM event_groups eg
      WHERE eg.event_id = NEW.container_id AND eg.group_id = NEW.group_id
    ) THEN
      RAISE EXCEPTION 'post group % is not one of event %''s groups', NEW.group_id, NEW.container_id
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint

CREATE TRIGGER posts_enforce_container_trg
  BEFORE INSERT OR UPDATE OF container_type, container_id, group_id ON posts
  FOR EACH ROW EXECUTE FUNCTION posts_enforce_container();--> statement-breakpoint

/* 0010's app_can_see_post, without the participant branch. */
CREATE OR REPLACE FUNCTION app_can_see_post(p_post_id bigint) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER PARALLEL SAFE
  SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM posts p
     WHERE p.id = p_post_id
       AND p.deleted_at IS NULL
       AND (
         EXISTS (
           SELECT 1 FROM groups g
            WHERE g.id = p.group_id
              AND g.deleted_at IS NULL
              AND g.privacy_level = 'public_group'
         )
         OR EXISTS (
           SELECT 1 FROM effective_memberships em
            WHERE em.group_id = p.group_id
              AND em.user_id  = nullif(current_setting('app.user_id', true), '')::bigint
              AND em.is_content_visible
         )
       )
  )
$$;--> statement-breakpoint

/* 0005's three admin-stat functions excluded conversation posts. There are no
   conversation posts, so the exclusion is simply gone; the counts are
   unchanged. */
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
      WHERE deleted_at IS NULL AND parent_id IS NULL),
    (SELECT count(*)::bigint FROM posts
      WHERE deleted_at IS NULL AND parent_id IS NOT NULL),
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
             AND p.created_at::date = d.day::date),
         (SELECT count(*)::bigint FROM posts p
           WHERE p.deleted_at IS NULL AND p.parent_id IS NOT NULL
             AND p.created_at::date = d.day::date),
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
     AND p.created_at >= now() - make_interval(days => p_days)
   GROUP BY u.id, u.username, u.name, u.avatar_upload_id
   ORDER BY n DESC, u.id
   LIMIT p_limit;
END
$$;--> statement-breakpoint

-- --- 6. Ruling 11: the vestigial column -------------------------------------
-- Nothing reads it. `src/data/uploads.ts` already called it vestigial and the
-- media endpoint derives the tier per request; the ETL stops carrying it in
-- the same commit.
ALTER TABLE uploads DROP COLUMN IF EXISTS secure;
