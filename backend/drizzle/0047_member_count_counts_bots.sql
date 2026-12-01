-- ===========================================================================
-- A GROUP'S BOT IS ONE OF ITS MEMBERS AFTER ALL — reverses 0040
-- ===========================================================================
--
-- 0040 took the bot out of `listMembersPage` and out of this count, on the
-- reasoning that a bot is plumbing rather than a person. The actual complaint
-- behind it was narrower than that conclusion: the bot sat in
-- `/grupper/{slug}/medlemmer` looking like an ordinary member, with a role
-- dropdown next to it offering a change that is not made there.
--
-- Hiding it fixed the dropdown and created a worse problem. A group with a bot
-- had a participant that posts, answers and appears in the @-mention picker,
-- and NOWHERE in the group's own member list saying so — the one place a
-- member would look to find out who is in here. The bot is visible in every
-- thread it replies to; the member list was the only surface pretending it did
-- not exist.
--
-- So it is listed again, with the `AI` badge it already carries everywhere
-- else and without the role control, which is the fix the original complaint
-- actually asked for.
--
-- AND THE COUNT COMES BACK WITH IT, which is the whole reason this migration
-- exists rather than a one-line change in `groups.ts`. 0040's own comment has
-- the rule: the list and the number must come from the same set, or a group
-- reads "3 medlemmer" over a list of 4. Reverting one without the other is the
-- bug 0040 was written to avoid, pointed the other way.
--
-- The CSV export (`listAllActiveMembers`) deliberately KEEPS excluding bots
-- and is not part of this. It is not the member list rendered differently — it
-- is an export of people's contact details for mailing them, and a row with a
-- name, no address and no person behind it is noise in that file. The list and
-- the count are what 0040's invariant named.
--
-- Otherwise identical to 0040 and 0013: same signature, same SECURITY DEFINER,
-- same secret-group visibility gate, same search_path and markers. A
-- CREATE OR REPLACE, so the GRANT to `theta_app` and the REVOKE from PUBLIC
-- both survive.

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
     WHERE m.group_id = p_group_id
       AND m.status   = 'active'
  ) ELSE 0 END
$$;--> statement-breakpoint

COMMENT ON FUNCTION app_group_member_count(bigint) IS
  'The live active-member count of a group, regardless of the viewer — the '
  'number on a private group''s shell (blocker F-3). SECURITY DEFINER because '
  'memberships_select hides the rows from a non-member and made the count 0. '
  'Counts a group bot, which is listed as a member too (0042, reversing 0040) '
  'and carries an AI badge there. The CSV export still skips bots.';--> statement-breakpoint
