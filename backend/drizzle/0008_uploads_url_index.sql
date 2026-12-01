-- ===========================================================================
-- UPLOADS: the lookup the serving routes do on every image.
--
-- `GET /uploads/*` resolves the path baked into migrated content
-- (`/uploads/default/original/1X/<sha1>.<ext>`) by exact match on
-- `uploads.url`. Without this index that is a sequential scan of `uploads` for
-- every avatar, cover and post image on every page — invisible on stage, which
-- has 76 rows, and the first thing to fall over in production, which does not.
-- Stage's small tables prove nothing; this is one of the places that matters.
--
-- `uploads_sha1_idx` already covers `/uploads/short-url/<base62>.<ext>`.
--
-- Hand-written (drizzle-kit generate --custom) and idempotent, like 0001 and
-- 0005. It only ADDS, so it merges with any other domain's migration.
-- ===========================================================================

CREATE INDEX IF NOT EXISTS "uploads_url_idx" ON "uploads" USING btree ("url");
