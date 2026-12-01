-- backend/drizzle/0038_publish_indexes.sql
-- OSO-490 slice 3. Three partial indexes for predicates that slice 2's jobs
-- and this slice's reads evaluate every five minutes / on every read:
--
--   uploads_processing_idx   `stuckProcessingIds` (the sweep) scans for
--                            status = 'processing'; prod `uploads` holds the
--                            Facebook import's media, so "small table" is not
--                            true there.
--   posts_unpublished_idx    `unpublishedWithNothingPendingForJob` (the repair
--                            arm) and every read's `published_at IS NULL`
--                            branch. Nearly every row is published, so the
--                            partial index is tiny.
--   messages_unpublished_idx same, for DMs.
--
-- This migration only ADDS indexes. Columns and policies are untouched.
CREATE INDEX IF NOT EXISTS uploads_processing_idx ON uploads (id) WHERE status = 'processing';--> statement-breakpoint
CREATE INDEX IF NOT EXISTS posts_unpublished_idx ON posts (id) WHERE published_at IS NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS messages_unpublished_idx ON messages (id) WHERE published_at IS NULL;
