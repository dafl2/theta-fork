-- ===========================================================================
-- NOBODY WAS BEING TOLD ABOUT THE MODERATION QUEUE
-- ===========================================================================
--
-- `notify_on_flags` was an opt-in defaulting to FALSE, inherited from the
-- plugin's `on_content_flagged`. Everything downstream of it worked: the
-- producers resolved recipients correctly, the `moderation` preference group
-- defaults to true on both channels, the queue and its badge were real. The
-- recipient list was simply empty for every group where no admin had found
-- the toggle buried on `/grupper/{slug}/admin/moderering`.
--
-- So a report reached nobody, and — worse — a post held by `approval_mode`
-- reached nobody while its author sat looking at a group that appeared to
-- have swallowed their post. The delay on that had no upper bound.
ALTER TABLE "memberships" ALTER COLUMN "notify_on_flags" SET DEFAULT true;--> statement-breakpoint

-- ===========================================================================
-- AND THE EXISTING ROWS, WHICH ARE THE ONES THAT MATTER
-- ===========================================================================
--
-- A default only answers for memberships created after this runs. Every group
-- that exists today already has its admins and moderators, and leaving them
-- on `false` would ship a fix that changes nothing for anybody currently
-- moderating anything.
--
-- THIS MAKES DELIVERY LOUDER, WHICH IS NORMALLY NOT A THING TO DO ON
-- SOMEBODY'S BEHALF — see 0030, which cleared `push_override` in one direction
-- only for exactly that reason. It is right here because of what the stored
-- `false` MEANS. It is not a choice anybody made: the column has never had any
-- value but its default for a member who did not go looking for the switch, so
-- `false` is overwhelmingly "never asked" rather than "asked for silence". The
-- two are indistinguishable in the column, and the tie is broken by which
-- error is worse — a moderator who wanted quiet gets one notification and
-- turns the switch back off, against an author whose post is invisible until
-- somebody happens to open a page.
--
-- ADMINS AND MODERATORS ONLY. `flag_notify_recipient_ids` filters on role
-- anyway, so setting it on a plain member's row would be a write that changes
-- no behaviour and a lie in the data — a member who is promoted later should
-- pick up the default as it is at that moment, not one backfilled onto them
-- while they had no queue to be paged about.
--
-- ACTIVE ONLY, for the same reason: a banned or pending row is not somebody
-- the fan-out reaches, and reinstating them should go through the default.
--
-- THE ROW TRIGGER COMES OFF FOR THE DURATION, for 0035's reason exactly.
-- `memberships` carries `memberships_sync_effective_trg` (0010), a FOR EACH ROW
-- trigger that resyncs `effective_memberships` for the row's group AND every
-- child of it. This statement touches fewer rows than 0035's did — admins and
-- moderators only — but on a corpus with tens of thousands of groups that is
-- still one full resync per row, under the lock this migration is already
-- holding. Skipping it is CORRECT and not merely faster: `effective_memberships`
-- is derived from `user_id`, `group_id` and `status`, and `notify_on_flags` is
-- none of those, so there is no derived row that could come out different for
-- having been recomputed. Both statements are inside the migration's
-- transaction, so an abort puts the trigger back with everything else.
ALTER TABLE memberships DISABLE TRIGGER memberships_sync_effective_trg;--> statement-breakpoint

UPDATE memberships
   SET notify_on_flags = true
 WHERE status = 'active'
   AND role IN ('admin', 'moderator')
   AND notify_on_flags = false;--> statement-breakpoint

ALTER TABLE memberships ENABLE TRIGGER memberships_sync_effective_trg;
