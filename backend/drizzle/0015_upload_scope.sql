-- ===========================================================================
-- UPLOAD SCOPES — the ACL that exists before the file is referenced
-- ===========================================================================
--
-- Spec §1.11 / D16. `src/data/media.ts` derives an upload's visibility from
-- whatever REFERENCES it, which is the right rule and has one hole: an upload
-- nothing references yet. Between `POST /uploads` and the write that consumes
-- the id, the only classification available is "the uploader, or staff".
--
-- The scope closes that window from the other end. The uploader declares what
-- the file is for, the server authorizes the claim at write time
-- (`src/modules/uploads/scope.ts`), and `POST /posts` can then refuse an
-- upload that was minted for a different group — §1.11's "owned by the author,
-- unconsumed, and scope-compatible".
--
-- WHY THE DEFAULT IS A REAL VALUE AND NOT NULL. Every migrated row and every
-- `/theta`-era upload predates the vocabulary; there are ~76 of the former on
-- the live instance and an unbounded number of the latter by cutover. A NULL
-- default would make `scope_type = 'group'` three-valued for the majority of
-- the table and would put an `IS NULL` arm into every comparison. `'legacy'`
-- is a value that says exactly what is true — this row was created before the
-- rule existed — and `scopeAdmits()` accepts it everywhere, which is what
-- keeps a migrated file re-attachable.
--
-- THE VOCABULARY THIS COLUMN CARRIES, as of this migration:
--
--     group  avatar  conversation  document  feedback  emoji  cover
--     profile_cover                      + legacy, for every pre-existing row
--
-- `profile_cover` was added by orchestrator ruling after the batch-1 review:
-- `cover` is group/event-scoped, so `canWriteToScope('cover', NULL)` is false
-- by construction and a PERSONAL profile cover (`PATCH /me {coverUploadId}`)
-- had no scope it could legally declare. It authorizes like `avatar` — owner
-- only, no group — and stores `scope_id NULL`.
--
-- ADDING A VALUE COSTS NOTHING HERE, which is the point of the paragraph
-- below: `profile_cover` needed no DDL at all, only the TypeScript enum. This
-- migration is unchanged in what it EXECUTES.
--
-- IDEMPOTENT THROUGHOUT — every statement is `IF NOT EXISTS`. There is no
-- `meta/0015_snapshot.json`, so the next `drizzle-kit generate` will diff
-- against 0014's snapshot and emit these two columns and this index again.
-- Re-running them is a no-op rather than an error; the snapshot should still
-- be reconciled once, outside this batch.
--
-- NO CHECK CONSTRAINT ON THE VOCABULARY, deliberately. The enum is frozen in
-- TypeScript (`UploadScope`, src/data/uploads.ts) and every writer goes
-- through one repository function; a database CHECK would make ADDING a value
-- — which spec §2.13 and the custom-emoji domain both need — a migration with
-- a table rewrite, in exchange for guarding a path no code can take.
--
-- THE INDEX IS ON THE PAIR. Neither half is selective on its own: `scope_type`
-- has eight values plus `legacy`, and `scope_id` collides across the kinds (a
-- group 1487 and a conversation 1487). Every query addresses both — the
-- compatibility check ("this upload, scoped to this group") and the reaper's
-- future sweep ("everything scoped to a group that was deleted").

ALTER TABLE uploads
  ADD COLUMN IF NOT EXISTS scope_type text NOT NULL DEFAULT 'legacy';--> statement-breakpoint

ALTER TABLE uploads
  ADD COLUMN IF NOT EXISTS scope_id bigint;--> statement-breakpoint

CREATE INDEX IF NOT EXISTS uploads_scope_idx
  ON uploads (scope_type, scope_id);
