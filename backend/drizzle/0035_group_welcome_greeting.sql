-- ===========================================================================
-- A GROUP MAY GREET THE PEOPLE WHO ARRIVE IN IT — OSO-347
-- ===========================================================================
--
-- Three nullable columns and one backfill, and they are one feature: a member
-- who arrives in a group is greeted by it, once, on the group's own page,
-- until they close it.
--
-- ---------------------------------------------------------------------------
-- EVERY GROUP HAS A GREETING, BECAUSE THE DEFAULT IS ITS OWN DESCRIPTION
-- ---------------------------------------------------------------------------
-- `welcome_text` is an OVERRIDE, not the feature. A group that has written
-- nothing greets new members with `description` — the sentence it already uses
-- to say what it is — so the greeting works on the day a group is created and
-- nobody has to write one per group to get the value. `welcome_text` is for
-- the groups that want to say something a description cannot ("skriv en
-- hilsen i tråden nedenfor").
--
-- The fallback lives in ONE place, `showWelcomeExpr` / `welcomeGreeting` in
-- src/data/groups.ts and modules/groups/serialize.ts, and the wire carries
-- BOTH the written override (for the settings form) and the resolved greeting
-- (for the card), precisely so no client re-derives it.
--
-- ---------------------------------------------------------------------------
-- WHY `welcome_text_set_at` EXISTS, WHICH IS THE ONLY NON-OBVIOUS COLUMN
-- ---------------------------------------------------------------------------
-- The obvious rule — "show it to every member who has not dismissed it" —
-- has one bad day in it: the day an admin of a group with 200 members finally
-- writes a greeting, and 200 people who have been there a year are told
-- "welcome". A greeting is for somebody who just arrived, so the rule has to
-- know when the greeting started existing.
--
-- IT IS STAMPED ON THE NULL -> NON-NULL TRANSITION ONLY. Not on every edit:
-- an admin fixing a typo the morning after writing the greeting must not
-- re-date it and take it away from the person who joined last night and has
-- not opened the app yet. Clearing the greeting clears the stamp with it, so
-- writing a new one later starts a new audience rather than silently reusing
-- the old date. `src/data/groups.ts` does this in the UPDATE statement itself
-- (a CASE over the OLD row), not with a read-modify-write, so two admins
-- saving at once cannot interleave into a lost stamp.
--
-- THE DEFAULT GREETING'S DATE IS THE GROUP'S OWN `created_at`, which is the
-- honest answer: the description has been the group's self-description for as
-- long as the group has existed. The predicate is therefore
-- `joined_at >= COALESCE(welcome_text_set_at, created_at)`, and that is what
-- makes the backfill below necessary rather than merely tidy.
--
-- The `groups_welcome_stamped` constraint below is that rule stated where it
-- cannot be forgotten: a WRITTEN greeting without a date would fall back to
-- `created_at` and be shown to the entire group, which is the loud version of
-- the bad day the column exists to prevent.
--
-- ---------------------------------------------------------------------------
-- ONE REPRESENTATION OF "NO GREETING", SAID HERE TOO
-- ---------------------------------------------------------------------------
-- Same argument as `conversations_name_shape` in 0024, and the same character
-- set: a row holding '' or E'\t' would satisfy `welcome_text IS NOT NULL`,
-- draw an empty card on every new member's first visit, and defeat the route's
-- trim-to-NULL. `btrim` with an explicit character set because the
-- one-argument form trims spaces only.
--
-- 2000 characters is the bound `UpdateGroupBody` declares. It is a greeting,
-- not the group's documentation — `description` and `rules_text` are where
-- the durable text lives, and both are already unbounded.
--
-- ---------------------------------------------------------------------------
-- NO NEW POLICY, AND THIS IS THE PART WORTH CHECKING RATHER THAN ASSUMING
-- ---------------------------------------------------------------------------
-- `groups_update` (0006) admits `app_is_group_admin(id)`, which is exactly who
-- `PATCH /groups/{ref}` lets set these two columns — so the greeting inherits
-- the group-settings rule with nothing added.
--
-- `memberships_update` (0006, widened in 0017) admits
-- `user_id = app_current_user_id()`, so a member may stamp their OWN
-- `welcome_dismissed_at` and nobody else's. That is the same arm
-- `is_favourite` and `last_visited_at` are already written through, and the
-- moderator arm added in 0017 is irrelevant here: dismissing somebody else's
-- greeting is not an operation any route offers.
-- ===========================================================================

ALTER TABLE groups ADD COLUMN IF NOT EXISTS welcome_text text;--> statement-breakpoint
ALTER TABLE groups ADD COLUMN IF NOT EXISTS welcome_text_set_at timestamp with time zone;--> statement-breakpoint

ALTER TABLE groups DROP CONSTRAINT IF EXISTS groups_welcome_text_shape;--> statement-breakpoint
ALTER TABLE groups ADD CONSTRAINT groups_welcome_text_shape
  CHECK (welcome_text IS NULL OR (btrim(welcome_text, E' \t\r\n\f\v') <> '' AND char_length(welcome_text) <= 2000));--> statement-breakpoint

ALTER TABLE groups DROP CONSTRAINT IF EXISTS groups_welcome_stamped;--> statement-breakpoint
ALTER TABLE groups ADD CONSTRAINT groups_welcome_stamped
  CHECK ((welcome_text IS NULL) = (welcome_text_set_at IS NULL));--> statement-breakpoint

ALTER TABLE memberships ADD COLUMN IF NOT EXISTS welcome_dismissed_at timestamp with time zone;--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- EVERYBODY WHO IS ALREADY HERE HAS ALREADY ARRIVED
-- ---------------------------------------------------------------------------
-- Without this, the deploy that ships the feature greets the entire platform:
-- the default greeting is the group's description, its date is the group's
-- `created_at`, and every existing member joined after that by construction.
-- Several thousand people would open Theta to a "Velkommen til <gruppe>" card
-- in every group they have been in for a year.
--
-- So the members who are here on the day this lands are recorded as ALREADY
-- GREETED. It is one statement, it is honest about what it means (they did
-- arrive, before there was anything to greet them with), and it makes the
-- feature start from the next person through the door — which is what a
-- welcome greeting is for.
--
-- `now()` rather than `joined_at`: the column records when the greeting was
-- dismissed, and nobody dismissed anything in 2024. A backfilled row says
-- "settled at deploy time", which is exactly what happened.
--
-- ACTIVE ROWS ONLY, and the exclusion is the point rather than an oversight. A
-- `pending` applicant approved next week has NOT arrived yet, and neither has
-- an `invited` row that is accepted tomorrow — both get `joined_at = now()` at
-- the moment they are let in (`activateInvitedMembership`), which is after this
-- ran, so they are greeted like anybody else walking through the door. That is
-- the whole case this feature exists for, and backfilling them would silently
-- delete it for everybody who was invited the week before the deploy.
--
-- ---------------------------------------------------------------------------
-- THE ROW TRIGGER COMES OFF FOR THE DURATION, AND THAT IS NOT AN OPTIMISATION.
-- `memberships` carries `memberships_sync_effective_trg` (0010), a FOR EACH ROW
-- trigger that calls `app_sync_effective_memberships()` — a DELETE plus a
-- re-INSERT out of `effective_memberships_source` for the row's group AND every
-- child of it. Left on, this one statement fires that resync once per membership
-- row: on the stage corpus (122,645 active rows over 47,514 groups) it pinned a
-- core at 100% for 25 minutes and never finished, holding the ACCESS EXCLUSIVE
-- lock this migration already took on `groups` and `memberships` the whole time
-- — which is the entire site down, not a slow deploy. Production is small enough
-- to survive it, and that is exactly why it would have gone unnoticed until the
-- corpus grew.
--
-- Skipping the sync is CORRECT here, not merely faster. `effective_memberships`
-- is derived from `user_id`, `group_id` and `status`, and this statement writes
-- `welcome_dismissed_at` and nothing else — there is no derived row that could
-- come out different for having been recomputed. A trigger that must fire on a
-- column it does not read is the definition of work with no result.
--
-- DISABLE/ENABLE rather than `session_replication_role`: the former needs the
-- table owner, which the migrator already is (`src/db/migrate.ts` connects as
-- the admin role), and the latter needs superuser, which it deliberately is not.
-- Both statements are inside the migration's transaction, so an abort puts the
-- trigger back with everything else — the failure mode where a crashed deploy
-- leaves `memberships` silently un-synced does not exist.
ALTER TABLE memberships DISABLE TRIGGER memberships_sync_effective_trg;--> statement-breakpoint

UPDATE memberships SET welcome_dismissed_at = now() WHERE status = 'active';--> statement-breakpoint

ALTER TABLE memberships ENABLE TRIGGER memberships_sync_effective_trg;
