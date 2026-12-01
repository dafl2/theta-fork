-- ===========================================================================
-- PEOPLE SEARCH BY NAME, FROM AN INDEX — OSO-1480
--
-- The people arm of `searchRanked` (src/data/discovery.ts) finds its
-- candidates with `users.name ILIKE '%term%'`, which no btree can serve:
-- `users_name_lower_idx` answers equality and prefixes only, so every
-- keystroke read all of `users`. Fine at a few hundred people, not at a
-- national membership. A trigram GIN index serves ILIKE with a leading
-- wildcard for any term of three characters or more (a two-character term,
-- the search's minimum, still reads the whole index, which is far smaller than
-- the table).
--
-- `pg_trgm` ships with Postgres and is a trusted extension (PG 13+), so the
-- database owner the migration runs as may create it; prod was confirmed able
-- to (Niels, 2026-11-11). IF NOT EXISTS, because a database that already has
-- it (or a test database built twice) must not fail here.
--
-- NOT CONCURRENTLY: drizzle's migrator runs the chain inside a transaction,
-- where CREATE INDEX CONCURRENTLY cannot run. On `users` (hundreds of rows in
-- prod today, thousands by the end of 2026) the plain build holds its write
-- lock for milliseconds.
--
-- Hand-written only: drizzle's schema DSL does not model the extension, so
-- the index is listed in `test/schema-drift.test.ts`'s HAND_WRITTEN_ONLY
-- rather than in `src/db/schema/users.ts`.
--
-- Expand-only: an extension and an index; nothing an older pod reads changes.
-- ===========================================================================

CREATE EXTENSION IF NOT EXISTS pg_trgm;--> statement-breakpoint

CREATE INDEX IF NOT EXISTS users_name_trgm_idx ON users USING gin (name gin_trgm_ops);
