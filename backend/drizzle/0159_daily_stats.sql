-- ===========================================================================
-- DAILY PLATFORM COUNTS FOR THE SLACK STATS BOT
-- ===========================================================================
--
-- One row per Copenhagen day: the function pins `timezone`, so
-- `created_at::date` is a Copenhagen date on any server. Written by the nightly
-- `theta.daily-stats` job at 00:05 for the day just ended, through
-- `app_snapshot_daily_stats()`, and read by the team's Slack bot.
-- Spec: theta-internal/plans/superpowers/specs/2026-11-27-slack-stats-bot-design.md.
--
-- WHO COUNTS: a person, not a bot (0074) and not an app-store review account
-- (OSO-1622), and not soft-deleted. Content counts only what such a person
-- wrote. DMs live in `messages`, not `posts`, so they are never counted.
--
-- ACTIVE USERS have no history to rebuild: `users.last_seen_at` is one
-- timestamp per person, overwritten. So the backfill at the bottom fills
-- every past day EXCEPT the three `active_*` columns, which stay NULL.
--
-- ACCESS: written only by the BYPASSRLS admin connection (the job and this
-- migration). `theta_app` gets nothing — no request reads or writes this
-- table. `theta_stats_reader` (NOLOGIN; the bot's `theta_stats` login role is
-- a CNPG managed role granted into it) can SELECT this table and nothing else.
--
-- WHY A SCHEMA OF ITS OWN: a role that can USE schema `public` can call every
-- function in it that PUBLIC may EXECUTE — the default — SECURITY DEFINER ones
-- included, some of which write and some of which trust `app.user_id`, which
-- any session can set. So the reader gets USAGE on `stats` only, never on
-- `public`. Prod already had PUBLIC's USAGE on `public` revoked (only
-- theta_app holds it); the REVOKE below makes every other database match.
--
-- Expand-only: a new table, a new function and a new role.

CREATE SCHEMA IF NOT EXISTS stats;
--> statement-breakpoint
REVOKE ALL ON SCHEMA stats FROM PUBLIC;
--> statement-breakpoint
REVOKE USAGE ON SCHEMA public FROM PUBLIC;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "stats"."daily_stats" (
	"day" date NOT NULL,
	"users_total" integer NOT NULL,
	"active_7d" integer,
	"active_30d" integer,
	"active_90d" integer,
	"signups" integer NOT NULL,
	"posts" integer NOT NULL,
	"comments" integer NOT NULL,
	"events" integer NOT NULL,
	"groups_total" integer NOT NULL,
	"groups_new" integer NOT NULL,
	"captured_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "daily_stats_pkey" PRIMARY KEY ("day")
);
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app_snapshot_daily_stats(p_day date, p_with_actives boolean)
  RETURNS void
  LANGUAGE sql
  SET search_path = public, pg_temp
  -- Days are Copenhagen days whatever the session's zone: prod's cluster is
  -- set to it, but a test database or another install may well be UTC.
  SET timezone = 'Europe/Copenhagen'
AS $$
  WITH humans AS (
    SELECT id, created_at, last_seen_at FROM users
     WHERE deleted_at IS NULL AND NOT is_bot AND NOT review_account
  ),
  -- The end of p_day, as an instant. "Active in 7 days" is measured back
  -- from here, not from when the job happens to run. `last_seen_at` is read
  -- NOW, so somebody seen yesterday and again today still counts; somebody who
  -- only signed up after p_day ended does not (`created_at < day_end`), or a
  -- late run would report more active users than users.
  bounds AS (SELECT (p_day + 1)::timestamptz AS day_end),
  content AS (
    SELECT p.parent_id IS NULL AS is_post
      FROM posts p
     WHERE p.deleted_at IS NULL
       AND p.created_at::date = p_day
       AND EXISTS (SELECT 1 FROM humans h WHERE h.id = p.author_id)
  )
  INSERT INTO stats.daily_stats (day, users_total, active_7d, active_30d, active_90d,
                           signups, posts, comments, events, groups_total, groups_new,
                           captured_at)
  SELECT
    p_day,
    (SELECT count(*) FROM humans WHERE created_at::date <= p_day),
    CASE WHEN p_with_actives THEN (SELECT count(*) FROM humans, bounds
      WHERE created_at < day_end AND last_seen_at > day_end - interval '7 days') END,
    CASE WHEN p_with_actives THEN (SELECT count(*) FROM humans, bounds
      WHERE created_at < day_end AND last_seen_at > day_end - interval '30 days') END,
    CASE WHEN p_with_actives THEN (SELECT count(*) FROM humans, bounds
      WHERE created_at < day_end AND last_seen_at > day_end - interval '90 days') END,
    (SELECT count(*) FROM humans WHERE created_at::date = p_day),
    (SELECT count(*) FROM content WHERE is_post),
    (SELECT count(*) FROM content WHERE NOT is_post),
    (SELECT count(*) FROM events e
      WHERE e.deleted_at IS NULL AND e.created_at::date = p_day
        AND NOT EXISTS (SELECT 1 FROM users b
                         WHERE b.id = e.author_id AND (b.is_bot OR b.review_account))),
    (SELECT count(*) FROM groups WHERE deleted_at IS NULL AND created_at::date <= p_day),
    (SELECT count(*) FROM groups WHERE deleted_at IS NULL AND created_at::date = p_day),
    now()
  ON CONFLICT (day) DO UPDATE SET
    users_total = EXCLUDED.users_total,
    -- A re-run without actives (a backfill) never erases a real count.
    active_7d = COALESCE(EXCLUDED.active_7d, stats.daily_stats.active_7d),
    active_30d = COALESCE(EXCLUDED.active_30d, stats.daily_stats.active_30d),
    active_90d = COALESCE(EXCLUDED.active_90d, stats.daily_stats.active_90d),
    signups = EXCLUDED.signups,
    posts = EXCLUDED.posts,
    comments = EXCLUDED.comments,
    events = EXCLUDED.events,
    groups_total = EXCLUDED.groups_total,
    groups_new = EXCLUDED.groups_new,
    captured_at = EXCLUDED.captured_at;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION app_snapshot_daily_stats(date, boolean) FROM PUBLIC;
--> statement-breakpoint
ALTER TABLE stats.daily_stats ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE stats.daily_stats FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'theta_stats_reader') THEN
    CREATE ROLE theta_stats_reader NOLOGIN;
  END IF;
  -- Belt and braces: 0001's default privileges are for schema public only.
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'theta_app') THEN
    EXECUTE 'REVOKE ALL ON stats.daily_stats FROM theta_app';
  END IF;
END $$;
--> statement-breakpoint
GRANT USAGE ON SCHEMA stats TO theta_stats_reader;
--> statement-breakpoint
GRANT SELECT ON stats.daily_stats TO theta_stats_reader;
--> statement-breakpoint
DROP POLICY IF EXISTS daily_stats_stats_reader ON stats.daily_stats;
--> statement-breakpoint
-- Every row is platform-wide counts; there is no viewer to filter by.
CREATE POLICY daily_stats_stats_reader ON stats.daily_stats FOR SELECT TO theta_stats_reader
  USING (true);
--> statement-breakpoint
-- Backfill: every day before today that has a user, without active counts.
SELECT app_snapshot_daily_stats(d::date, false)
  FROM generate_series(
         (SELECT min(created_at AT TIME ZONE 'Europe/Copenhagen')::date FROM users),
         (now() AT TIME ZONE 'Europe/Copenhagen')::date - 1,
         interval '1 day') AS d;
