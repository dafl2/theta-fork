-- OSO-1339 — WHAT A PICTURE SHOWS, IN WORDS (WCAG 1.1.1).
--
-- A screen reader could only say "Billede" for a picture in a post, a
-- comment or a message. The composer now offers an optional description per
-- image, written by the person who attached it, and every reader of the
-- picture uses it as the picture's text alternative.
--
-- ON THE LINK ROW, NOT THE UPLOAD. The words belong to the picture AS SHOWN
-- in one post or message: the same file attached twice keeps two
-- descriptions, and every path that deletes or scrubs a post or a message
-- (`app_scrub_author_deleted_post`, `app_scrub_deleted_message`, the cascades
-- from `posts`/`messages`) already deletes these rows, so the words go with
-- them and nothing has to remember to clear them. Written in the same INSERT
-- as the row (`attachments[].altText` on the attach bodies).
--
-- `post_attachments.alt_text` — a post's, a comment's or an event post's
-- picture (all three are rows of `posts`). Plain text, like the body beside it.
--
-- `message_attachments.alt_text` — a DM's picture. DM TEXT (DM spec §2), so
-- sealed under the conversation's key like the message body, with
-- `message_attachments:<message id>:<upload id>:alt_text:c=<conversation>` as
-- its AAD (`attachmentAltRef`). The CHECK is drizzle/0096's for every DM text
-- column: sealed or absent. It is VALID at once: the column is new and NULL.
--
-- `dm_reports.messages_snapshot[*].pictures` — a report's frozen copy of a
-- reported message's descriptions, sealed like the line's `text`
-- (`snapshotPictureRef`). The CHECK is the line text's, for the new key; VALID
-- at once, as no line has `pictures` yet.
--
-- NULL is "no description" in both: every row before this one, and every one
-- whose writer left the field empty. No backfill.
--
-- Expand-only: two nullable columns and a key on a jsonb line that an older
-- pod neither reads nor writes (its INSERTs name their columns, so they write
-- NULL; its snapshot lines have no `pictures`).
ALTER TABLE post_attachments ADD COLUMN alt_text text;--> statement-breakpoint

COMMENT ON COLUMN post_attachments.alt_text IS
  'The author''s description of this image in this post, read out by screen readers; NULL for none. OSO-1339.';--> statement-breakpoint

ALTER TABLE message_attachments ADD COLUMN alt_text text;--> statement-breakpoint

ALTER TABLE message_attachments ADD CONSTRAINT message_attachments_alt_text_sealed
  CHECK (alt_text IS NULL OR alt_text LIKE 'dm1.%');--> statement-breakpoint

COMMENT ON COLUMN message_attachments.alt_text IS
  'A DM image''s description, SEALED under the conversation key (AAD message_attachments:<message>:<upload>:alt_text). NULL for none. OSO-1339.';--> statement-breakpoint

ALTER TABLE dm_reports ADD CONSTRAINT dm_reports_snapshot_pictures_sealed CHECK (
  NOT jsonb_path_exists(messages_snapshot, '$[*].pictures[*] ? (!(@ starts with "dm1."))')
);
