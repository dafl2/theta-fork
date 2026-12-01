-- ===========================================================================
-- AN UPLOAD CAN BE UNFINISHED — OSO-426, media pipeline slice 3
-- ===========================================================================
--
-- One column, one value on every row that exists today. `uploads` has so far
-- described a file that was COMPLETE the moment `POST /uploads` answered 201:
-- the bytes were validated, hashed, hygiened and stored inside the request,
-- so there was no state between "no row" and "a servable file".
--
-- Video breaks that. `theta-internal/port/media-pipeline.md` §3.2 puts the transcode in
-- a job, because ffmpeg on a 60-second clip is tens of seconds and cannot run
-- inside an HTTP request — and the row has to exist BEFORE the work rather
-- than after it, for three reasons that are already true in this codebase:
-- the scope ACL (`uploads.scope_type`/`scope_id`) is what protects a file in
-- the window before any FK points at it, and it only exists ON A ROW; the
-- reaper's `expiresUnusedAt` contract wants a row it can collect if the member
-- abandons the composer; and `GET /uploads/{id}` — the endpoint the composer
-- polls — needs something to read.
--
-- So the row exists while the file is not yet servable, and this column is the
-- one honest way to say so.
--
--     processing   the bytes on `url` are the member's ORIGINAL and the job
--                  that will replace them has not finished
--     ready        the row describes the file we serve. The default.
--     failed       the job ran and could not produce a servable file. The
--                  attachment is REFUSED (§3.5); the original is never served
--                  as a fallback, because serving it is the exact symptom
--                  OSO-437 reported.
--
-- ---------------------------------------------------------------------------
-- NOT NULL WITH A DEFAULT, AND THEREFORE NO BACKFILL
-- ---------------------------------------------------------------------------
-- Every existing row IS ready — it was written by a path that stored final
-- bytes synchronously — so the default states a fact rather than guessing one.
-- Postgres 11+ stores a non-volatile `ADD COLUMN … DEFAULT` in the catalogue
-- instead of rewriting the heap, so this is an O(1) metadata change even
-- though the column is NOT NULL.
--
-- NULLABLE WAS THE OTHER OPTION AND IT IS WORSE for the same reason
-- `scope_type` chose `'legacy'` over NULL in drizzle/0015: a three-valued
-- column puts an `IS NULL` arm into every comparison, and "unfinished" is
-- precisely the condition that must never be mistaken for "unknown".
--
-- ---------------------------------------------------------------------------
-- THE CHECK CONSTRAINT — the one place the vocabulary is closed
-- ---------------------------------------------------------------------------
-- drizzle/0015 argued AGAINST a CHECK on `scope_type`, and the argument does
-- not carry over. That vocabulary was expected to GROW (custom emoji, feedback,
-- covers — and `profile_cover` duly arrived), so a CHECK would have made every
-- new value a migration. This one is a STATE MACHINE with three states and no
-- fourth in prospect; the cost of the constraint is a value nobody will need
-- to add, and what it buys is that a typo'd transition ('READY', 'done') fails
-- loudly at the write instead of becoming a row that no predicate matches and
-- that no member can ever attach.
--
-- ---------------------------------------------------------------------------
-- NO INDEX, DELIBERATELY
-- ---------------------------------------------------------------------------
-- Nothing scans for `status = 'processing'`: the composer polls ONE id it is
-- holding (`GET /uploads/{id}`, a primary-key read), the job addresses ONE id
-- it was handed, and the reaper is FK-based and does not care what state a row
-- is in — an unreferenced `processing` or `failed` row is collectable exactly
-- like any other. An index here would serve a sweep that does not exist.
--
-- ---------------------------------------------------------------------------
-- NO RLS CHANGE. `uploads` has no policy of its own and this does not give it
-- one: an upload still has no visibility of its own and still inherits it from
-- whatever references it (`src/data/media.ts`). `status` says whether the FILE
-- is finished, never who may read it.
-- ===========================================================================

ALTER TABLE uploads
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'ready';--> statement-breakpoint

ALTER TABLE uploads DROP CONSTRAINT IF EXISTS uploads_status_known;--> statement-breakpoint

ALTER TABLE uploads ADD CONSTRAINT uploads_status_known
  CHECK (status IN ('ready', 'processing', 'failed'));
