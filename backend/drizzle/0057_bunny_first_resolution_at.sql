-- OSO-714 — WHEN THE FIRST RENDITION APPEARED, AS OPPOSED TO WHEN THE UPLOAD
-- STARTED.
--
-- `ready` is Bunny status 3 (the whole ladder). A video that reports 4 (the
-- first rendition) and then goes quiet must still publish eventually, and the
-- sweep's net for that has to measure time spent AT 4 — not the row's age.
-- The row's age is dominated by Bunny's free queue, measured at 18 minutes
-- against a 77-second gap between 4 and 3, so a net keyed on `created_at`
-- fires on ordinary uploads and republishes the very bug this issue is about.
--
-- NULL on every row that has never been seen at status 4, which is every local
-- upload and every Bunny video that went straight from encoding to finished.
ALTER TABLE uploads ADD COLUMN bunny_first_resolution_at timestamptz;--> statement-breakpoint

COMMENT ON COLUMN uploads.bunny_first_resolution_at IS
  'When Bunny first reported status 4 (first rendition ready) for this video. '
  'The sweep publishes a video stuck at 4 measured from HERE, never from '
  'created_at, which carries the encoding queue. OSO-714.';
