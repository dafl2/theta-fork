-- ===========================================================================
-- MODERATION FLAGS — the three statements the routes were only ASSERTING
-- ===========================================================================
--
-- Hand-written, and every statement is idempotent: re-running this file on a
-- database that already carries it must be a no-op, because that is the only
-- way a hand-written migration can be re-applied safely after a partial run.
--
-- Three things, all of them the same shape of defect: a rule that the
-- application layer states and the database does not, so the rule holds only
-- for as long as exactly one code path is the only writer.
--
--   1. ONE REPORT PER (post, viewer). `PostCapabilities.flag` advertises it,
--      `POST /posts/{id}/flags` answers 409 on the second one, and behind both
--      there was a read (`flaggedByViewerFor`) in a different statement from
--      the insert. Three simultaneous taps from one member all read "not
--      flagged yet" and all inserted: three queue rows and three
--      `notifyContentFlagged` fan-outs to every moderator, from one member, on
--      a route §2.11 #106 does not rate-limit. An invariant a capability
--      publishes and an error code promises is a CONSTRAINT.
--
--   2. THE REPORTER ARM ON THE INSERT POLICY. 0017 narrowed the flag verdict
--      to moderators but shipped `moderation_flags_insert` as
--      `WITH CHECK (app_can_see_group_content(group_id) OR app_is_staff())`,
--      so at the database level any content-visible member could insert a
--      report ATTRIBUTED TO SOMEBODY ELSE, with a verdict already recorded on
--      it, and the queue would render both as fact. No route does that today
--      — `insertFlag` always writes `user.id` — so this is defence in depth,
--      which is exactly what an RLS policy is for.
--
--   3. `is_automatic` AS A RECORDED FACT. The wire's `Flag.isAutomatic` meant
--      `flagged_by_id IS NULL`, and that column is `ON DELETE SET NULL`. Erase
--      a reporter (GDPR, ETL reconciliation) and their human report starts
--      claiming the WORDLIST raised it. That does not degrade the audit trail,
--      it inverts it. The fact is now written when the row is written.
--
-- WHY NOT A CHECK CONSTRAINT tying `is_automatic` to `flagged_by_id IS NULL`:
-- it would be re-evaluated by the FK's own `SET NULL` update and would then
-- make DELETING A USER fail. The two columns are deliberately allowed to
-- disagree after an erasure — that disagreement IS the preserved fact.

-- --------------------------------------------------------------- 3. column
ALTER TABLE moderation_flags
  ADD COLUMN IF NOT EXISTS is_automatic boolean NOT NULL DEFAULT false;--> statement-breakpoint

-- Backfill, once. Every EXISTING authorless flag is an automatic one: nothing
-- has ever hard-deleted a user on this deployment (the erasure path is what
-- this column is being added ahead of), so `flagged_by_id IS NULL` is still a
-- true reading of the history at this instant. It stops being one the moment
-- the first user row is deleted, which is why it is being recorded now.
UPDATE moderation_flags SET is_automatic = true
 WHERE flagged_by_id IS NULL AND is_automatic = false;--> statement-breakpoint

-- ----------------------------------------------------------- 1. the unique
-- Duplicates first, or the index cannot be built. Keeps the EARLIEST report
-- per (post, reporter) — the one that actually raised the case and the one the
-- moderators have been looking at — and removes the racers behind it. On a
-- database that never lost the race this deletes nothing.
DELETE FROM moderation_flags f
 WHERE f.flagged_by_id IS NOT NULL
   AND EXISTS (
     SELECT 1 FROM moderation_flags k
      WHERE k.post_id = f.post_id
        AND k.flagged_by_id = f.flagged_by_id
        AND (k.created_at, k.id) < (f.created_at, f.id)
   );--> statement-breakpoint

-- NULLS ARE DISTINCT, which is the default and is wanted: `flagged_by_id IS
-- NULL` is the AUTOMATIC flag (`contentRepo.flagPostForReview`), and the
-- wordlist may legitimately raise a second hold on a post it already held —
-- there is no reporter for the constraint to be about. Only a PERSON's report
-- is one-per-post.
CREATE UNIQUE INDEX IF NOT EXISTS moderation_flags_post_flagged_by_uniq
  ON moderation_flags (post_id, flagged_by_id);--> statement-breakpoint

-- --------------------------------------------------- 2. the reporter arm
-- Replaces 0017's version of the same policy. Stated in full rather than
-- ALTERed so that reading this file tells you what the policy IS.
--
-- `flagged_by_id IS NULL` stays admitted: that is the wordlist/approval-mode
-- hold, which `contentRepo.flagPostForReview` inserts AS THE POSTING MEMBER.
-- Requiring a moderator there would break every automatic flag.
DROP POLICY IF EXISTS moderation_flags_insert ON moderation_flags;--> statement-breakpoint
CREATE POLICY moderation_flags_insert ON moderation_flags FOR INSERT
  WITH CHECK (
    (app_can_see_group_content(group_id) OR app_is_staff())
    AND (flagged_by_id IS NULL OR flagged_by_id = app_current_user_id())
  );
