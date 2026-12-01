-- OSO-1158 — HOW LONG A VIDEO IS, so a client can show "1:23" on its poster
-- before it plays.
--
-- Whole seconds, rounded. Nothing reads a fraction: the number is a label on
-- a still, and Bunny's own `length` is already whole seconds.
--
-- Filled when a video settles `ready`: off Bunny's video object for a `bunny`
-- row (the same read that brings its dimensions), off ffprobe of the produced
-- MP4 for a `local` one. NULL on everything else, and on a video whose length
-- nobody could say. `tools/video-duration-backfill.ts` fills the Bunny videos
-- that were already ready before this column existed.
ALTER TABLE uploads ADD COLUMN duration_seconds integer;--> statement-breakpoint

COMMENT ON COLUMN uploads.duration_seconds IS
  'A ready video''s length in whole seconds, from Bunny (`length`) or ffprobe. '
  'NULL for non-videos and where the length is unknown. OSO-1158.';
