-- WHICH GROUPS HOST AN EVENT, for a viewer who may not see the event.
--
-- A private event answers 404 to a non-member (E7/D7). The page they land on
-- from a shared link still names the group so they can ask to join it — a
-- deliberate, narrow widening (2026-10-05): it says that an event with this id
-- exists and which group hosts it, and nothing about the event itself (no
-- title, time or place). SECURITY DEFINER because `events` and `event_groups`
-- are under RLS and hide exactly this row from exactly this caller.
--
-- A SECRET group is left out unless the caller is a member of it: a secret
-- group's existence is never told to an outsider (`groupExists`), and a
-- private event hosted only by secret groups therefore answers nothing.
CREATE OR REPLACE FUNCTION app_event_host_groups(p_event_id bigint)
RETURNS TABLE (group_id bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT g.id
  FROM events e
  JOIN event_groups eg ON eg.event_id = e.id
  JOIN groups g ON g.id = eg.group_id
  WHERE e.id = p_event_id
    AND e.deleted_at IS NULL
    AND g.deleted_at IS NULL
    AND (g.privacy_level <> 'secret_group' OR app_is_active_member(g.id))
  -- The order `groupsForEvents` gives: clients open the first.
  ORDER BY eg.created_at, g.id
$$;--> statement-breakpoint
COMMENT ON FUNCTION app_event_host_groups(bigint) IS
  'Hosting groups of an event for GET /events/:id/host-groups — the page a '
  'non-member sees on a private event''s link. SECURITY DEFINER because the '
  'event is hidden from that caller by RLS. Returns group ids only, and never a '
  'secret group the caller is not in.';--> statement-breakpoint

REVOKE ALL ON FUNCTION app_event_host_groups(bigint) FROM PUBLIC;--> statement-breakpoint

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'theta_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION app_event_host_groups(bigint) TO theta_app';
  END IF;
END $$;
