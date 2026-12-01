import { date, integer, pgSchema, primaryKey } from "drizzle-orm/pg-core";
import { nowDefault, ts } from "./_shared.ts";

/** Its own schema so the bot's role never needs USAGE on `public` (0159). */
export const statsSchema = pgSchema("stats");

/**
 * ONE ROW OF PLATFORM-WIDE COUNTS PER COPENHAGEN DAY (drizzle/0159), in `stats`.
 *
 * Written once a night by the `theta.daily-stats` job, through
 * `app_snapshot_daily_stats()`, and read by the team's Slack stats bot as the
 * `theta_stats_reader` role, which can read this table and nothing else.
 * Counts only: no row names a person, a group or a post.
 *
 * `active_*` are NULL on days the migration backfilled: `users.last_seen_at`
 * is overwritten, so "who was active on 3 March" cannot be reconstructed
 * afterwards, only counted on the night itself.
 */
export const dailyStats = statsSchema.table(
  "daily_stats",
  {
    day: date().notNull(),
    usersTotal: integer().notNull(),
    active7d: integer("active_7d"),
    active30d: integer("active_30d"),
    active90d: integer("active_90d"),
    signups: integer().notNull(),
    posts: integer().notNull(),
    comments: integer().notNull(),
    events: integer().notNull(),
    groupsTotal: integer().notNull(),
    groupsNew: integer().notNull(),
    capturedAt: ts().notNull().default(nowDefault),
  },
  (t) => [primaryKey({ name: "daily_stats_pkey", columns: [t.day] })],
);
