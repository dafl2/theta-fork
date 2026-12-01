-- ===========================================================================
-- ONE LINEAR ISSUE PER FEEDBACK — A CONSTRAINT, NOT AN INSPECTION
-- ===========================================================================
--
-- `POST /api/v1/admin/feedbacks/{id}/linear-issue` advertised itself as
-- "idempotent by inspection: a row that already carries a linearIssueUrl is
-- returned untouched". It read the row, saw NULL, called Linear, and wrote the
-- answer back — a read-then-write under READ COMMITTED, which is not an
-- invariant. `Idempotency-Key` did not save it either: that serialises only
-- requests SHARING a key, and `@theta/api-client` mints a FRESH key on every
-- POST, which is exactly what a UI double-click sends.
--
-- Proved before this migration existed: two concurrent taps, two keys, one
-- feedback -> `createIssue` called TWICE, both 200, and the row recording only
-- the second. The first issue existed in Linear with nothing in this database
-- pointing at it — unreachable forever, because "inspection" can only ever
-- find what the row knows.
--
-- ---------------------------------------------------------------------------
-- WHY A CLAIM AND NOT A UNIQUE INDEX
-- ---------------------------------------------------------------------------
-- A unique index on the recorded issue would constrain the WRITE, and the
-- write is not the problem: the problem is that two requests both decide to
-- CALL LINEAR. The duplicate is created in somebody else's system before this
-- database is asked anything a second time, so what has to be serialised is
-- the DECISION, and it has to be serialised BEFORE the call and WITHOUT
-- holding a transaction open across it (a 30 s Linear timeout per attachment,
-- on a pool of 10).
--
-- So: two columns and a conditional UPDATE.
--
--   UPDATE feedbacks
--      SET linear_issue_claimed_at = now(), linear_issue_claimed_by = $admin
--    WHERE id = $id
--      AND linear_issue_url IS NULL
--      AND (linear_issue_claimed_at IS NULL OR linear_issue_claimed_at < $stale)
--   RETURNING linear_issue_claimed_at
--
-- The second of two concurrent statements BLOCKS on the row lock, re-evaluates
-- the predicate against the committed row, and matches nothing. That is the
-- constraint: exactly one request is ever told "you own the create".
--
-- ---------------------------------------------------------------------------
-- PREVENTION, NOT ADOPTION — THE QUESTION THE REVIEW ASKED
-- ---------------------------------------------------------------------------
-- An issue created in Linear that this database does not know about cannot be
-- ADOPTED back: `issueCreate` accepts no client-supplied deduplication token
-- (see `modules/feedback/linear.ts`), and searching for "an issue whose body
-- looks like this feedback" is a guess that would attach the wrong tracker
-- item to a submission on any false positive. So the duplicate must be
-- PREVENTED, and it is — for every case where this process stays alive.
--
-- The one case left is a CRASH between `issueCreate` returning and the
-- recording transaction committing. That cannot be closed from this side, but
-- it is no longer INVISIBLE, which is the second half of what the review
-- asked: the claim is still standing, so
--
--   SELECT id, linear_issue_claimed_at, linear_issue_claimed_by
--     FROM feedbacks
--    WHERE linear_issue_url IS NULL AND linear_issue_claimed_at IS NOT NULL
--
-- names every row where a create was attempted and never recorded, and the
-- partial index below is what makes that a cheap operational question rather
-- than a table scan. Before this migration the same event left NO trace at
-- all.
--
-- ---------------------------------------------------------------------------
-- A CLAIM EXPIRES, BECAUSE A CRASHED CLAIM MUST NOT STRAND THE ROW
-- ---------------------------------------------------------------------------
-- The takeover window is computed in `src/routes/v1/admin.ts` from the two
-- numbers that bound the outbound work — `MAX_FEEDBACK_IMAGE_UPLOADS` and the
-- Linear client's per-call timeout — so it cannot silently fall below the time
-- a legitimate slow request needs. Past it, the next tap takes the claim over
-- and creates the issue: one duplicate a human closes, which is strictly
-- better than a submission that can never be sent to Linear again.
--
-- NO `NOT NULL`, NO DEFAULT: the columns are empty for every existing row and
-- for every row that has already been triaged, which is what "no claim" means.
ALTER TABLE feedbacks
  ADD COLUMN IF NOT EXISTS linear_issue_claimed_at timestamptz;--> statement-breakpoint

ALTER TABLE feedbacks
  ADD COLUMN IF NOT EXISTS linear_issue_claimed_by bigint;--> statement-breakpoint

DO $$
BEGIN
  ALTER TABLE feedbacks
    ADD CONSTRAINT feedbacks_linear_issue_claimed_by_users_id_fk
    FOREIGN KEY (linear_issue_claimed_by) REFERENCES users(id) ON DELETE SET NULL;
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint

-- The operational question above, and nothing else: a partial index over the
-- rows where a create was attempted and never recorded. It is tiny by
-- construction — a row leaves it as soon as the issue is recorded or the claim
-- is released.
CREATE INDEX IF NOT EXISTS feedbacks_linear_issue_unrecorded_idx
  ON feedbacks (linear_issue_claimed_at)
  WHERE linear_issue_url IS NULL AND linear_issue_claimed_at IS NOT NULL;--> statement-breakpoint

COMMENT ON COLUMN feedbacks.linear_issue_claimed_at IS
  'Set by the request that owns the Linear create, cleared when the issue is '
  'recorded or the attempt fails. NOT NULL with linear_issue_url NULL means a '
  'create is in flight — or died before it could be recorded.';--> statement-breakpoint

COMMENT ON COLUMN feedbacks.linear_issue_claimed_by IS
  'The admin whose request holds the claim. Diagnostic only: the claim is '
  'owned by (id, linear_issue_claimed_at), which is what the release compares.';
