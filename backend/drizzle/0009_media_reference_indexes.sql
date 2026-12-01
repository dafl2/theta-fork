-- ===========================================================================
-- MEDIA: the six index probes that authorize an image.
--
-- `GET /theta/media/:id` answers "may this viewer have these bytes" by asking
-- what REFERENCES the upload — see src/modules/media/access.ts. That is one
-- EXISTS per referencing column, and until now only two of the eight columns
-- were indexed (`post_attachments_upload_id_idx`,
-- `message_attachments_upload_id_idx`, both from 0000).
--
-- The other six were sequential scans. On stage, with 76 uploads and 27k
-- groups, that is invisible. In production it is a full scan of `users` and of
-- `groups` FOR EVERY AVATAR ON EVERY PAGE, which is not a slow endpoint, it is
-- a dead box. Stage's small tables prove nothing; this is one of the places
-- that matters.
--
-- All six are PARTIAL where the column is nullable, because "has a cover
-- image" is a small minority of rows in every one of these tables and the
-- index has no reason to carry the NULLs. `documents.upload_id` and
-- `custom_emojis.upload_id` are NOT NULL, so theirs are plain.
--
-- Hand-written (drizzle-kit generate --custom) and idempotent, like 0001, 0005
-- and 0008. It only ADDS, so it merges with any other domain's migration.
-- ===========================================================================

CREATE INDEX IF NOT EXISTS "users_avatar_upload_id_idx"
  ON "users" USING btree ("avatar_upload_id")
  WHERE "avatar_upload_id" IS NOT NULL;--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "user_profiles_cover_image_id_idx"
  ON "user_profiles" USING btree ("cover_image_id")
  WHERE "cover_image_id" IS NOT NULL;--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "groups_cover_image_id_idx"
  ON "groups" USING btree ("cover_image_id")
  WHERE "cover_image_id" IS NOT NULL;--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "events_cover_image_id_idx"
  ON "events" USING btree ("cover_image_id")
  WHERE "cover_image_id" IS NOT NULL;--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "documents_upload_id_idx"
  ON "documents" USING btree ("upload_id");--> statement-breakpoint

CREATE INDEX IF NOT EXISTS "custom_emojis_upload_id_idx"
  ON "custom_emojis" USING btree ("upload_id");
