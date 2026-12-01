-- ===========================================================================
-- A GROUP'S BOT IS NOT ONE OF ITS MEMBERS
-- ===========================================================================
--
-- The bot holds a real membership row, and it has to: that is what lets it
-- read and write the group's content under the same RLS as everybody else
-- (0034). But it is plumbing, not a person. It was showing up in
-- `/grupper/{slug}/medlemmer` as an ordinary member with a role dropdown next
-- to it, which is both wrong to look at and wrong to offer — a bot's role is
-- not a thing to change there; it is managed on the group's bot page.
--
-- `listMembersPage` and `listAllActiveMembers` (the CSV export) now filter
-- `users.is_bot`. THIS FUNCTION IS THE OTHER HALF: it is the number on the
-- group header and in every listing facet, and leaving it counting bots would
-- put a group at "3 medlemmer" over a list of 2. The list and the count must
-- come from the same set.
--
-- Everything else about the function is unchanged from 0013 — the
-- SECURITY DEFINER, the secret-group visibility gate, the search_path, the
-- STABLE/PARALLEL SAFE markers. Only the counted set narrows. It is a
-- CREATE OR REPLACE of the same signature, so the existing GRANT to
-- `theta_app` and the REVOKE from PUBLIC both survive.

CREATE OR REPLACE FUNCTION app_group_member_count(p_group_id bigint)
  RETURNS integer
  LANGUAGE sql STABLE SECURITY DEFINER PARALLEL SAFE
  SET search_path = public, pg_temp
AS $$
  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM groups g
     WHERE g.id = p_group_id
       AND g.deleted_at IS NULL
       AND (
         g.privacy_level <> 'secret_group'
         OR EXISTS (
              SELECT 1 FROM effective_memberships em
               WHERE em.group_id = g.id
                 AND em.user_id  = nullif(current_setting('app.user_id', true), '')::bigint
                 AND em.is_content_visible
            )
       )
  ) THEN (
    SELECT count(*)::int FROM memberships m
      JOIN users u ON u.id = m.user_id
     WHERE m.group_id = p_group_id
       AND m.status   = 'active'
       AND NOT u.is_bot
  ) ELSE 0 END
$$;--> statement-breakpoint

COMMENT ON FUNCTION app_group_member_count(bigint) IS
  'The live active-member count of a group, regardless of the viewer — the '
  'number on a private group''s shell (blocker F-3). SECURITY DEFINER because '
  'memberships_select hides the rows from a non-member and made the count 0. '
  'Excludes group bots (0038): they hold a membership row so RLS lets them '
  'read and post, but they are not members and the member list does not show '
  'them either.';--> statement-breakpoint
