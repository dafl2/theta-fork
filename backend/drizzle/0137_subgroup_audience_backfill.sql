-- ===========================================================================
-- EXISTING SUB-GROUPS: ONLY THE CLEAN ONES BECOME MEMBERS-ONLY (OSO-1452, D5)
-- ===========================================================================
--
-- A sub-group is CLEAN when making it members-only changes nothing anybody
-- outside the parent has today (plan P6, a stricter reading of the spec's
-- "all active members are members of the parent"):
--
--  (a) every non-bot row that is active, pending or invited belongs to an
--      effective member of its parent: no member is removed, no application
--      or invitation is withdrawn;
--  (b) it hosts no live public post and no live public event (P9 would
--      otherwise silently un-publish them, /tilmeld links included);
--  (c) no open email invitation (not accepted, not declined; they never
--      expire) is addressed to somebody who is not a parent member, including
--      an address with no account yet (signing up would then be refused).
--
-- Only clean ones flip. Nothing is removed, refused, un-published or
-- notified: the UPDATE fires groups_sync_effective_trg per row, and its sweep
-- finds nothing, which is what clean means. The rest stay open and their
-- admins choose (the flip previews who would be removed).
-- ===========================================================================

UPDATE groups g
   SET audience = 'members_only',
       updated_at = now()
 WHERE g.parent_id IS NOT NULL
   AND g.deleted_at IS NULL
   AND g.audience = 'open'
   -- (a)
   AND NOT EXISTS (
     SELECT 1 FROM memberships m
       JOIN users u ON u.id = m.user_id
      WHERE m.group_id = g.id
        AND m.status IN ('active', 'pending', 'invited')
        AND NOT u.is_bot
        AND NOT EXISTS (
          SELECT 1 FROM effective_memberships pem
           WHERE pem.group_id = g.parent_id
             AND pem.user_id = m.user_id
             AND pem.is_content_visible))
   -- (b) mirrors app_is_public_post (0081) and app_event_is_public (0102)
   AND NOT (g.allow_public_posts AND (
        EXISTS (SELECT 1 FROM posts p
                 WHERE p.group_id = g.id
                   AND p.is_public
                   AND p.parent_id IS NULL
                   AND p.container_type = 'group'
                   AND p.deleted_at IS NULL)
     OR EXISTS (SELECT 1 FROM event_groups eg
                  JOIN events e ON e.id = eg.event_id
                 WHERE eg.group_id = g.id
                   AND e.is_public
                   AND NOT e.is_private
                   AND e.deleted_at IS NULL)))
   -- (c) mirrors invites_group_id_pending_idx; a NULL user_id never matches
   AND NOT EXISTS (
     SELECT 1 FROM invites i
      WHERE i.group_id = g.id
        AND i.accepted_at IS NULL
        AND i.declined_at IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM effective_memberships pem
           WHERE pem.group_id = g.parent_id
             AND pem.user_id = i.user_id
             AND pem.is_content_visible));--> statement-breakpoint

-- A drift-free end state, whatever ran before.
SELECT app_rebuild_effective_memberships();
