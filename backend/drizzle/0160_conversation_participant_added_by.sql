-- ===========================================================================
-- OSO-1630: WHO BROUGHT A SEAT IN
-- ===========================================================================
--
-- Every participant of a conversation may now add people, not only the one
-- who started it. Whether a newcomer gets the conversation as a REQUEST is
-- decided by the ADDER's prior contact with them, so the request is from the
-- adder, and the request banner's name and its "Rapportér" must say so.
-- Nothing recorded the adder: the "<name> blev tilføjet" line is authored by
-- the newcomer (quirk Q20), and `created_by_id` is who started the thread.
--
-- `added_by_id` is who brought the seat in: the creator for a seat made when
-- the conversation was started, the adder for one added later. NULL for the
-- creator's own seat, for a group's own chat (its seats follow membership),
-- and once that account is deleted (ON DELETE SET NULL). NULL is an honest
-- "nobody to name": a deleted adder must not leave the request pinned on the
-- creator, who may never have contacted the person.
--
-- THE BACKFILL IS EXACT. Before this migration only the creator could add,
-- and the seats made at creation were the creator's too, so every existing
-- seat other than the creator's own in a conversation that is not a group's
-- chat was brought in by `created_by_id`. One set-based UPDATE; a NULL
-- `created_by_id` (a deleted creator) leaves NULL.
--
-- Expand-only. The previous build never reads or writes the column; seats it
-- creates during the rollout stay NULL. Safe to run twice.

ALTER TABLE "conversation_participants" ADD COLUMN IF NOT EXISTS "added_by_id" bigint;--> statement-breakpoint
ALTER TABLE "conversation_participants"
  DROP CONSTRAINT IF EXISTS "conversation_participants_added_by_id_users_id_fk",
  ADD CONSTRAINT "conversation_participants_added_by_id_users_id_fk"
    FOREIGN KEY ("added_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
-- An account deletion finds the seats it added without a scan.
CREATE INDEX IF NOT EXISTS "conversation_participants_added_by_id_idx" ON "conversation_participants" USING btree ("added_by_id") WHERE "conversation_participants"."added_by_id" IS NOT NULL;--> statement-breakpoint
UPDATE conversation_participants cp
   SET added_by_id = c.created_by_id
  FROM conversations c
 WHERE c.id = cp.conversation_id
   AND c.group_id IS NULL
   AND c.created_by_id IS NOT NULL
   AND cp.added_by_id IS NULL
   AND cp.user_id IS NOT NULL  -- a deleted account's nameless seat (0108) names nobody
   AND cp.user_id <> c.created_by_id;
