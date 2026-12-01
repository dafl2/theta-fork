-- ===========================================================================
-- WHERE A VIDEO'S BYTES LIVE — OSO-645 / OSO-652 (Bunny Stream, fase 1)
-- ===========================================================================
--
-- Video moves to Bunny Stream; images, audio and documents do not move at all.
-- The `uploads` row REMAINS THE IDENTITY (decision V2): wire URLs stay
-- `/api/v1/media/{id}/…`, and nothing that references an upload learns or
-- cares where the bytes are. These two columns are the whole footprint of that
-- decision in the schema.
--
-- `host` says which pipeline owns the bytes:
--
--   'local'  the SeaweedFS/S3 store via `uploads.url` — every row written
--            before this migration, and every non-video row forever.
--   'bunny'  Bunny Stream; `external_id` carries the video GUID and `url`
--            holds the inert `bunny://<guid>` marker (`keyForUrl` answers
--            null for it, so no local-store arm can accidentally serve it).
--
-- TEXT WITH A CHECK rather than an enum, for the same reason `status` is
-- (drizzle/0025): adding a member to a pg enum is a migration with a lock,
-- adding one to a check is a check swap, and the vocabulary is read through
-- `UploadHost` in `src/data/uploads.ts` either way.
--
-- `external_id` is NULL for every local row, so the partial index costs
-- nothing on the vast majority of the table and makes the webhook's
-- guid → row lookup an index probe. It is deliberately NOT unique: Bunny
-- guids are unique on Bunny's side, and a uniqueness claim here would turn a
-- replayed create (idempotent retry that lost its `once()` row) into a
-- constraint error on a path that must stay idempotent.

ALTER TABLE "uploads" ADD COLUMN "host" text NOT NULL DEFAULT 'local';
ALTER TABLE "uploads" ADD COLUMN "external_id" text;--> statement-breakpoint

ALTER TABLE "uploads" ADD CONSTRAINT "uploads_host_known"
  CHECK ("host" IN ('local', 'bunny'));--> statement-breakpoint

CREATE INDEX "uploads_external_id_idx" ON "uploads" ("external_id")
  WHERE "external_id" IS NOT NULL;
