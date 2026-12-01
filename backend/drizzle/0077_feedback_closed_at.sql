-- ===========================================================================
-- FEEDBACK RETENTION — new-cluster encryption spec, Part 5 (numbered 0077:
-- after main's 0076 at the freeze, 2026-10-01)
-- ===========================================================================
--
-- `closed_at` is when a feedback was first marked solved/ignored; reopening
-- clears it. The nightly purge deletes feedback closed more than 180 days ago
-- (FEEDBACK_RETENTION_DAYS in modules/notifications/jobs.ts); its
-- feedback_uploads cascade and the OSO-701 reaper takes the files.
--
-- BACKFILL WITH now(), NOT updated_at: nothing is deleted on the day this
-- ships — every already-closed feedback gets the full 180 days from here.
ALTER TABLE feedbacks ADD COLUMN IF NOT EXISTS closed_at timestamptz;--> statement-breakpoint

UPDATE feedbacks SET closed_at = now()
 WHERE status <> 'open' AND closed_at IS NULL;--> statement-breakpoint

CREATE INDEX IF NOT EXISTS feedbacks_closed_at_idx ON feedbacks (closed_at)
  WHERE closed_at IS NOT NULL;--> statement-breakpoint

COMMENT ON COLUMN feedbacks.closed_at IS
  'First time the feedback was marked solved/ignored; NULL while open. '
  'Deleted 180 days after this by runPurgeExpiredDataJob.';
