-- ===========================================================================
-- SECRET GROUPS BECOME SKJULT — OSO-932
--
-- A `secret_group` used to hide its existence: `groups_select` (0010 §8)
-- refused its row to everybody without an effective membership, and
-- `app_group_member_count` (0047) answered 0 for it. It is now SKJULT —
-- left out of listings, search and suggestions, but OPEN TO ANYBODY WITH THE
-- LINK, who sees exactly what a private group shows: name, description,
-- member count, application questions, the join button. Its posts stay
-- members-only; nothing here touches a content policy.
--
-- So the row policy admits every live group, as the app's PAGE rule does
-- (`groupExists`, src/db/visibility.ts). A policy narrower than that rule
-- would make the rule dead: the page would 404 from an empty read. The
-- LISTED rule (`groupListed`) — not Skjult, or an effective member — is now
-- enforced in the app alone, by every listing, search and suggestion that
-- applies it. That is the same arrangement a private group's shell has
-- always had.
--
-- EXPAND-SAFE. The previous build keeps serving while this runs, and it still
-- filters every shell read with the OLD `groupExists` (not secret, or a
-- member), so for the length of the rollout it hides Skjult groups exactly as
-- before. Nothing here is a rename or a drop.
-- ===========================================================================

DROP POLICY IF EXISTS groups_select ON groups;--> statement-breakpoint
CREATE POLICY groups_select ON groups FOR SELECT
  USING (deleted_at IS NULL);--> statement-breakpoint

-- The number on the shell, which a Skjult group's shell now shows like a
-- private group's. Otherwise identical to 0047: same signature, SECURITY
-- DEFINER, search_path and markers; CREATE OR REPLACE keeps the GRANT to
-- `theta_app` and the REVOKE from PUBLIC.
CREATE OR REPLACE FUNCTION app_group_member_count(p_group_id bigint)
  RETURNS integer
  LANGUAGE sql STABLE SECURITY DEFINER PARALLEL SAFE
  SET search_path = public, pg_temp
AS $$
  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM groups g
     WHERE g.id = p_group_id
       AND g.deleted_at IS NULL
  ) THEN (
    SELECT count(*)::int FROM memberships m
     WHERE m.group_id = p_group_id
       AND m.status   = 'active'
  ) ELSE 0 END
$$;
