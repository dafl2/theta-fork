-- OSO-1429 — WHERE A COVER'S SQUARE SITS.
--
-- Covers are 3:1, and every small picture of a group or an event (the
-- sidebar, Mine grupper, search hits, notifications, the app's lists) is a
-- square. Until now each client cut the middle out of the 3:1 picture. The
-- cover editor now lets the uploader drag a square across the picture, and
-- the server renders that slice as the `sq96`/`sq192` variants.
--
-- On the UPLOAD, not on the group or the event: the square belongs to the
-- picture, both kinds of cover share it, and every serializer that already
-- holds `cover_image_id` can name the square variant without another join.
-- It is set with the bytes (`POST /uploads`, the `squareAt` field) and never
-- changed, which is what lets the variant's URL be cached for good: a new
-- square is a new upload.
--
-- 0 is the left (or top) edge, 100 the right (or bottom), along the room the
-- longer side leaves. NULL is the centre: every upload before this one, and
-- every upload that is not a cover. No backfill.
--
-- Expand-only: a nullable column an older pod neither reads nor writes.
ALTER TABLE uploads ADD COLUMN square_at smallint;--> statement-breakpoint

ALTER TABLE uploads ADD CONSTRAINT uploads_square_at_range CHECK (square_at BETWEEN 0 AND 100);--> statement-breakpoint

COMMENT ON COLUMN uploads.square_at IS
  'Where a cover''s square thumbnail sits along its longer side, 0-100; NULL is the centre. Set at upload, never changed. OSO-1429.';
