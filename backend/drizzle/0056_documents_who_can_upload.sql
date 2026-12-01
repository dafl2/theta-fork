-- ===========================================================================
-- WHO MAY PUT A FILE IN A GROUP'S DOCUMENT TAB — OSO-717
-- ===========================================================================
--
-- Until now: ANY ACTIVE MEMBER, with no way for a group to say otherwise, and
-- the only people who could touch somebody ELSE's file or a folder were group
-- admins — moderators had no say at all (`canModerate` was never called in
-- `routes/v1/documents.ts`). Both halves were wrong in opposite directions.
--
-- The rule now: only moderators and admins may do anything but read, UNLESS
-- the group turns member uploads on. This column is that switch, and it has
-- exactly the shape `custom_emojis_who_can_add` already has — one more
-- per-group "who may do this", read by one predicate, not a new mechanism.
--
-- THE DEFAULT IS THE STRICT ONE, so a group that has never thought about it
-- gets the curated shelf.

CREATE TYPE "public"."document_upload_policy" AS ENUM('members', 'moderators_only');--> statement-breakpoint
ALTER TABLE "groups" ADD COLUMN "documents_who_can_upload" "document_upload_policy" DEFAULT 'moderators_only' NOT NULL;--> statement-breakpoint

-- ===========================================================================
-- BACKFILL — a group that is ALREADY using member uploads keeps them
-- ===========================================================================
--
-- The default above is a TIGHTENING: every existing group would silently lose
-- a capability its members have been using. So any group whose tab already
-- holds a file published by somebody who is not one of its moderators or
-- admins is switched to `members` — the evidence that this group works that
-- way is the file itself.
--
-- `effective_memberships`, not `memberships`, so a sub-group whose uploads all
-- came from a parent-group admin is correctly left on the default — that is
-- the same "effective role" every other rule in this schema reads (drizzle/0010).
--
-- A group whose only uploader has since left, or been demoted, counts: they
-- were a member when they published, and the point of this backfill is not to
-- relitigate who may upload but to avoid taking something away in silence.
UPDATE groups g
   SET documents_who_can_upload = 'members'
 WHERE EXISTS (
   SELECT 1
     FROM documents d
    WHERE d.group_id = g.id
      AND d.uploaded_by_id IS NOT NULL
      AND NOT EXISTS (
        SELECT 1 FROM effective_memberships em
         WHERE em.group_id = g.id
           AND em.user_id = d.uploaded_by_id
           -- `effective_role`, the column that answers AUTHORISATION
           -- questions — `role` is what the API reports, and it is NULL for
           -- a lapsed membership that `effective_role` also refuses.
           AND em.effective_role IN ('moderator', 'admin')
      )
 );
