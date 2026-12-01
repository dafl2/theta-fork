-- ===========================================================================
-- SEVERAL REACTIONS PER PERSON (OSO-1242)
-- ===========================================================================
--
-- A member may react to a post or comment with several emojis, as in Slack.
-- The unique key moves from (user, post) to (user, post, emoji): one row per
-- emoji a person used, never two of the same. Every existing row already
-- satisfies the new key, so nothing is backfilled.
--
-- NOT expand-only. The previous build upserts ON CONFLICT (user_id, post_id),
-- and that statement fails once the old index is gone, so a reaction made on
-- an old pod during the rolling deploy is a 500 until it is replaced. The
-- table is small; both statements are quick.
--
-- After 0123 (#819) in the journal, with a later `when`: drizzle applies only
-- what is newer than the newest migration a database has run.
CREATE UNIQUE INDEX IF NOT EXISTS reactions_user_id_post_id_emoji_key
  ON reactions (user_id, post_id, emoji);--> statement-breakpoint
DROP INDEX IF EXISTS reactions_user_id_post_id_key;
