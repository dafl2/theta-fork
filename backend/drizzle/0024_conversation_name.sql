-- ===========================================================================
-- A GROUP CONVERSATION MAY BE GIVEN A NAME — OSO-442
-- ===========================================================================
--
-- One nullable column. `conversations` has never had a title, and the absence
-- was deliberate: the Discourse private-message topic it replaced carried one,
-- but it was a generated UUID — unreadable, never rendered, and the reason
-- next-app builds a conversation's label out of its participant list instead.
--
-- This column is the opposite of that one. It is written by a participant,
-- through `PATCH /conversations/{id}`, and it is what the screen renders when
-- it is set. NULL — the default, and what every existing row keeps — means
-- "no name", and the participant list stays the label. Nothing is backfilled
-- and no naming step is imposed on anybody.
--
-- ---------------------------------------------------------------------------
-- WHY THE CHECK CONSTRAINT, AND WHY IT IS NOT JUST A LENGTH
-- ---------------------------------------------------------------------------
-- There must be exactly ONE representation of "unnamed". A row holding '' or
-- '   ' would render as an empty header on every surface while defeating the
-- `name ?? participantNames(...)` fallback that is supposed to catch it, and
-- the route (which trims, and folds a blank result to NULL) is not the only
-- thing that can reach this table. So the database says it too.
--
-- `btrim(name, E' \t\r\n\f\v')` NAMES THE CHARACTERS ON PURPOSE. One-argument
-- `btrim` trims SPACES ONLY, so a name of E'\t' or E'\n' would satisfy a
-- `btrim(name) <> ''` check and land on the header as blank — the exact hole
-- this constraint exists to close. The set is the one JavaScript's `.trim()`
-- strips (which is what the route applies before it ever gets here), so the
-- database agrees with the route rather than being laxer than it.
--
-- 80 characters is the same bound `UpdateConversationBodySchema` declares.
-- It is a label for a chat header, not a document title.
--
-- ---------------------------------------------------------------------------
-- NO NEW POLICY. THIS IS THE PART WORTH CHECKING RATHER THAN ASSUMING.
-- ---------------------------------------------------------------------------
-- `conversations_update` (migration 0001) is already
--
--     USING (app_is_participant(id)) WITH CHECK (app_is_participant(id))
--
-- so a non-participant cannot write this column, and neither can platform
-- staff — `app_is_participant` has no staff arm, which is the one place in the
-- surface where staff are already excluded and must stay excluded. The seat
-- check the ROUTE makes is narrower still (`requireSeat` refuses a `left`
-- seat, which the policy admits), and that layering is the existing shape for
-- every other DM write: RLS is the backstop, the route is the rule.
-- ===========================================================================

ALTER TABLE conversations ADD COLUMN IF NOT EXISTS name text;--> statement-breakpoint

ALTER TABLE conversations DROP CONSTRAINT IF EXISTS conversations_name_shape;--> statement-breakpoint
ALTER TABLE conversations ADD CONSTRAINT conversations_name_shape
  CHECK (name IS NULL OR (btrim(name, E' \t\r\n\f\v') <> '' AND char_length(name) <= 80));
