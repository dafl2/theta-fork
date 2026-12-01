-- ===========================================================================
-- THE MOVE CHECKS PUBLIC CONTENT TOO (OSO-1452, D13 mirrors D5)
-- ===========================================================================
--
-- 0135's app_move_group made an attached group members-only when (a) all its
-- people and (c) all its open email invitations belong to the new parent,
-- and skipped 0137's (b): a group hosting a live public post or a public
-- event. Attached, it became members-only and P9 un-published that content
-- at once, /tilmeld links included. Now it stays open, as the D5 backfill
-- leaves such a group open. Same signature, same RETURNS void (postgres.js
-- prepared statements), so CREATE OR REPLACE is safe on a rolling deploy.
-- ===========================================================================

CREATE OR REPLACE FUNCTION app_move_group(p_group_id bigint, p_parent_id bigint, p_privacy privacy_level)
  RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
DECLARE
  v_privacy privacy_level;
  v_clean boolean;
BEGIN
  IF NOT (app_is_staff()
          OR (app_is_group_admin(p_group_id)
              AND (p_parent_id IS NULL OR app_is_group_admin(p_parent_id)))) THEN
    RAISE EXCEPTION 'not allowed to move group %', p_group_id USING ERRCODE = '42501';
  END IF;
  -- Backstop for the route's own check: never attach under a deleted group.
  IF p_parent_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM groups WHERE id = p_parent_id AND deleted_at IS NULL) THEN
    RAISE EXCEPTION 'group % is not live', p_parent_id
      USING ERRCODE = 'check_violation', CONSTRAINT = 'groups_parent_live';
  END IF;

  SELECT coalesce(p_privacy, g.privacy_level) INTO v_privacy
    FROM groups g WHERE g.id = p_group_id AND g.deleted_at IS NULL;
  IF NOT FOUND THEN RETURN; END IF;

  IF p_parent_id IS NULL THEN
    v_clean := false;
  ELSE
    -- D13 mirrors D5 (P6): clean = no non-bot active, pending or invited row
    -- of somebody who is not an effective member of the NEW parent, no
    -- open email invitation to one (an address with no account included:
    -- its signup would hit the members-only guard), and no live public post
    -- or event: all three of 0137's conditions, (a), (c) and (b).
    v_clean := NOT EXISTS (
      SELECT 1 FROM memberships m
        JOIN users u ON u.id = m.user_id
       WHERE m.group_id = p_group_id
         AND m.status IN ('active', 'pending', 'invited')
         AND NOT u.is_bot
         AND NOT EXISTS (
           SELECT 1 FROM effective_memberships pem
            WHERE pem.group_id = p_parent_id
              AND pem.user_id = m.user_id
              AND pem.is_content_visible))
      AND NOT EXISTS (
      SELECT 1 FROM invites i
       WHERE i.group_id = p_group_id
         AND i.accepted_at IS NULL
         AND i.declined_at IS NULL
         AND NOT EXISTS (
           SELECT 1 FROM effective_memberships pem
            WHERE pem.group_id = p_parent_id
              AND pem.user_id = i.user_id
              AND pem.is_content_visible))
      -- 0137's (b): no live public post or public event, which P9 would
      -- otherwise un-publish at once (/tilmeld links included). Only content
      -- that is public NOW counts: a sub-group that is already members-only
      -- keeps old is_public flags (P9 hides them, nothing clears them), and
      -- those must not make it open again.
      AND NOT EXISTS (
      SELECT 1 FROM groups x
       WHERE x.id = p_group_id
         AND (x.parent_id IS NULL OR x.audience = 'open')
         AND x.allow_public_posts
         AND (EXISTS (SELECT 1 FROM posts p
                       WHERE p.group_id = x.id
                         AND p.is_public
                         AND p.parent_id IS NULL
                         AND p.container_type = 'group'
                         AND p.deleted_at IS NULL)
           OR EXISTS (SELECT 1 FROM event_groups eg
                        JOIN events e ON e.id = eg.event_id
                       WHERE eg.group_id = x.id
                         AND e.is_public
                         AND NOT e.is_private
                         AND e.deleted_at IS NULL)));
  END IF;

  UPDATE groups
     SET parent_id = p_parent_id,
         audience = CASE WHEN v_clean THEN 'members_only' ELSE 'open' END,
         privacy_level = v_privacy,
         -- As PATCH does: a non-public group always requires approval, and
         -- never federates (CHECK groups_activity_pub_public_only would
         -- otherwise raise on a non-public result).
         requires_approval = CASE WHEN v_privacy <> 'public_group' THEN true ELSE requires_approval END,
         activity_pub_enabled = CASE WHEN v_privacy <> 'public_group' THEN false ELSE activity_pub_enabled END,
         updated_at = now()
   WHERE id = p_group_id AND deleted_at IS NULL;
END
$$;--> statement-breakpoint

REVOKE ALL ON FUNCTION app_move_group(bigint, bigint, privacy_level) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_move_group(bigint, bigint, privacy_level) TO theta_app;
