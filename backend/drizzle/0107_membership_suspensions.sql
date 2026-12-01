-- ===========================================================================
-- A SUSPENDED MEMBER IS STILL A MEMBER (OSO-1105)
-- ===========================================================================
--
-- A suspension used to be a ban with an end date: `status = 'banned'` plus
-- `banned_until`. Every read in the system counts `status = 'active'` as
-- membership, so a suspended member lost the group from their side menu, from
-- the member list and — in a private group — lost sight of its content, and
-- was told "Du skal være medlem af gruppen" when they tried to comment.
--
-- A suspension is now a restriction on an ACTIVE row: they read, they are
-- listed, they RSVP; they do not post, comment, react or vote. Enforcement
-- reads `suspended_until > now()` at request time, so the row needs no sweep
-- to end it — the hourly `expire-temp-bans` job only clears the columns and
-- tells the member.
--
-- `banned` now means permanent, with one exception: a member who LEAVES while
-- suspended keeps a `banned` row with `banned_until` = the end of the
-- suspension, and `suspended_until` kept beside it, so leaving and rejoining
-- is not a way round it. The sweep deletes that row when it runs out
-- (src/data/notifications.ts, `expireTempBansForJob`).
--
-- EXPAND ONLY. `banned_until` and `ban_reason` stay: the previous build reads
-- them during the rolling deploy, and the legacy rows below still use them.
-- The backfill below DOES change what the previous build sees: for the minutes
-- it still serves, a backfilled member is `active` to a build that has never
-- heard of `suspended_until`, and may post. Accepted — the alternative is a
-- two-deploy backfill for a handful of rows.

ALTER TABLE memberships ADD COLUMN IF NOT EXISTS suspended_until timestamptz;--> statement-breakpoint
ALTER TABLE memberships ADD COLUMN IF NOT EXISTS suspension_reason text;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS memberships_suspended_until_idx
  ON memberships (suspended_until) WHERE suspended_until IS NOT NULL;--> statement-breakpoint

-- Running temp bans on admitted plain members become suspensions. Everything
-- else stays where it is and runs out through the existing sweep: a temp ban
-- on somebody never admitted (declined from the waiting list for a while,
-- OSO-558) is not a suspension of a member, and a temp-banned moderator or
-- admin cannot be expressed any more — suspending one is refused — so they are
-- left banned rather than silently demoted or handed their powers back early.
UPDATE memberships
   SET status = 'active',
       suspended_until = banned_until,
       suspension_reason = ban_reason,
       banned_until = NULL,
       ban_reason = NULL
 WHERE status = 'banned'
   AND banned_until > now()
   AND joined_at IS NOT NULL
   AND role = 'member';
