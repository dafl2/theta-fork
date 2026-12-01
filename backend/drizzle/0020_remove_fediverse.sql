-- ===========================================================================
-- REMOVE THE FEDIVERSE FEATURE — ruling O-23
-- ===========================================================================
--
-- Following remote accounts is removed rather than ported: it had one user,
-- it was never really tested, and it is not wanted. What comes out here is the
-- storage; the routes, the resolver, the merged-feed cursor and the polling
-- job come out in the same change.
--
-- THERE IS NOTHING TO MIGRATE AND NOTHING TO PRESERVE. Measured against the
-- migrated production corpus:
--
--     fediverse_accounts       0 rows
--     fediverse_items          0 rows
--     fediverse_subscriptions  0 rows
--
-- Two `user_profiles` rows carry `fediverse_enabled`, one a non-default
-- `fediverse_feed_mode`. No other column, view or function reads either, so
-- dropping them loses two booleans nothing consumes. This migration is
-- therefore DESTRUCTIVE AND FINAL: there is no down migration, and recovering
-- the shape means recovering `db/schema/fediverse.ts` from git.
--
-- WRITTEN BY HAND, AND IDEMPOTENT. Every statement is `IF EXISTS`, so it is
-- safe on a database that already lacks the objects — a fresh environment
-- built from a later snapshot, or a re-run after a partial failure.
--
-- ORDER MATTERS: `fediverse_items` and `fediverse_subscriptions` both carry an
-- FK to `fediverse_accounts`, so the children go first. `CASCADE` is not used
-- anywhere below on purpose — if some object outside this list still depends
-- on one of these, this migration should FAIL and be looked at rather than
-- quietly dropping whatever that object was.

DROP TABLE IF EXISTS "fediverse_items";--> statement-breakpoint
DROP TABLE IF EXISTS "fediverse_subscriptions";--> statement-breakpoint
DROP TABLE IF EXISTS "fediverse_accounts";--> statement-breakpoint

-- The two per-user settings. `fediverse_feed_mode` is the only column of the
-- enum type, so the type is droppable immediately after it.
ALTER TABLE "user_profiles" DROP COLUMN IF EXISTS "fediverse_enabled";--> statement-breakpoint
ALTER TABLE "user_profiles" DROP COLUMN IF EXISTS "fediverse_feed_mode";--> statement-breakpoint

DROP TYPE IF EXISTS "public"."fediverse_feed_mode";
