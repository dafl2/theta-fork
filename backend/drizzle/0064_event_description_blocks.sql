-- ===========================================================================
-- EVENT DESCRIPTIONS AS STRUCTURED BLOCKS — OSO-838
-- ===========================================================================
--
-- `description_blocks` is to `description_html` what `posts.body_blocks` is to
-- `posts.body_html` (0062, OSO-777): the same write-time parse, as data, so
-- the native app can draw an event description without a parser.
--
-- NULLABLE, AND NOT BACKFILLED HERE — for 0062's reason: rendering needs
-- markdown-it. `tools/body-blocks/event-descriptions.ts`, run once the rollout
-- has FINISHED, fills existing rows; until then the API serves
-- `descriptionBlocks: null` and a client falls back to `description`. The old
-- build neither reads nor writes the column, so an edit it makes during the
-- rolling deploy leaves the pre-edit blocks behind; the tool's full pass
-- rewrites those too.
--
-- IF NOT EXISTS, as 0058/0062: a development database may have it from a
-- manual run.

ALTER TABLE "events" ADD COLUMN IF NOT EXISTS "description_blocks" jsonb;
