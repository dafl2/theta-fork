-- ===========================================================================
-- DOWNLOAD DINE DATA: WHAT THE MEMBER CHOSE TO INCLUDE — OSO-814
-- ===========================================================================
--
-- The member picks which kinds of file go into the zip, and whether videos
-- come as originals or as the compressed copy that is played on the site. The
-- job reads the choice off the row. src/db/schema/data-exports.ts says why.
--
-- Additive only. The defaults are what the running build does today (every
-- file goes in), except `video_originals`: that default is the new behaviour,
-- and the build before this one never reads the column.

ALTER TABLE data_exports
  ADD COLUMN include_images boolean NOT NULL DEFAULT true,
  ADD COLUMN include_videos boolean NOT NULL DEFAULT true,
  ADD COLUMN include_files boolean NOT NULL DEFAULT true,
  ADD COLUMN video_originals boolean NOT NULL DEFAULT false;
