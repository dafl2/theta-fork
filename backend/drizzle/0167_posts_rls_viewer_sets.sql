-- ===========================================================================
-- POSTS RLS, EVALUATED ONCE PER QUERY — OSO-1676 (A)
--
-- `posts_all` called `app_can_see_group_content(group_id)` (or, for an event
-- post, `app_can_see_event(container_id)`) ON EVERY ROW. Both are SECURITY
-- DEFINER, so Postgres cannot inline them: each row ran the function's own
-- subqueries again. The 2026-12-01 launch load test measured about 1 ms per
-- post row on the prod primary, and the comment walk, the group feed and the
-- home feed all read hundreds of rows a page.
--
-- Now the policy asks the same question once per query: the viewer's whole
-- answer is a SET, computed by a function called from an uncorrelated
-- `IN (SELECT …)`. Postgres runs that as a hashed SubPlan — built the first
-- time a row needs it, once per statement, and probed per row by hash. A
-- statement that never meets an event post never builds the event set.
--
-- THE SAME RULE, RESTATED AS A SET. Each function is the set of ids for which
-- the per-row function answers true, arm for arm:
--
--   app_viewer_content_group_ids()  ⇔  app_can_see_group_content(g)
--     · the viewer's content-visible effective memberships, plus
--     · every live public group that is top-level, open, or whose parent the
--       viewer is in (0136's sub-group rule, through the same
--       `app_user_in_group`).
--
--   app_viewer_event_ids()  ⇔  app_can_see_event(e)
--     · the viewer authored it, or
--     · is invited to it (`app_viewer_is_invited`, spelled as the join), or
--     · is a content-visible member of a group it is shared in — for a
--       private event that is the whole rule, and for a non-private one it is
--       half of `app_can_see_group_content`, so it is admitted by both, or
--     · it is NOT private and is shared in a public group the viewer may see
--       (the other half), or
--     · it is NOT private, `app_event_is_public`, and the viewer RSVP'd
--       going/interested.
--
-- `test/rls-viewer-sets.test.ts` pins both equivalences over a matrix of
-- viewers × groups/events; the RLS and ACL suites pass unchanged.
--
-- PL/pgSQL, NOT SQL: a SQL function's body is planned again on every call,
-- which measured ~0.2 ms per set build; PL/pgSQL keeps the plan for the
-- session, ~0.04 ms. Each statement that reads posts builds one set per
-- reference to `posts`, so it adds up over a page.
--
-- PUBLIC GROUPS ARE IN THE SET. They could be many at national scale; the
-- set is hashed, so the per-row cost does not grow with it, and building it
-- is one index scan on `groups_privacy_level_idx` per statement that reads
-- posts in a group.
--
-- USING ONLY. `WITH CHECK` keeps the per-row functions: a write checks one
-- row, and leaving it alone keeps every write exactly where it was.
-- `posts_public_select` (0081) is untouched: its `is_public` column test
-- already short-circuits the function for every non-public row.
--
-- EXPAND-ONLY. Two new functions and a policy body that answers exactly as
-- the old one did; the previous build reads the same rows.
-- ===========================================================================

CREATE OR REPLACE FUNCTION app_viewer_content_group_ids()
  RETURNS SETOF bigint
  LANGUAGE plpgsql STABLE PARALLEL SAFE SECURITY DEFINER
  SET search_path = public, pg_temp
  ROWS 100
AS $$
BEGIN
  RETURN QUERY
  SELECT em.group_id FROM effective_memberships em
   WHERE em.user_id = nullif(current_setting('app.user_id', true), '')::bigint
     AND em.is_content_visible
  UNION
  SELECT g.id FROM groups g
   WHERE g.deleted_at IS NULL
     AND g.privacy_level = 'public_group'
     AND (g.parent_id IS NULL OR g.audience = 'open'
          OR app_user_in_group(g.parent_id, nullif(current_setting('app.user_id', true), '')::bigint));
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app_viewer_content_group_ids() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_viewer_content_group_ids() TO theta_app;--> statement-breakpoint

CREATE OR REPLACE FUNCTION app_viewer_event_ids()
  RETURNS SETOF bigint
  LANGUAGE plpgsql STABLE PARALLEL SAFE SECURITY DEFINER
  SET search_path = public, pg_temp
  ROWS 100
AS $$
BEGIN
  RETURN QUERY
  SELECT e.id FROM events e
   WHERE e.author_id = nullif(current_setting('app.user_id', true), '')::bigint
  UNION
  SELECT e.id FROM users u
    JOIN event_invitees ei ON ei.email = lower(btrim(u.email))
    JOIN events e ON e.id = ei.event_id
   WHERE u.id = nullif(current_setting('app.user_id', true), '')::bigint
     AND e.invite_only
     AND u.active
     AND NOT u.staged
     AND u.deleted_at IS NULL
  UNION
  SELECT eg.event_id FROM effective_memberships em
    JOIN event_groups eg ON eg.group_id = em.group_id
   WHERE em.user_id = nullif(current_setting('app.user_id', true), '')::bigint
     AND em.is_content_visible
  UNION
  SELECT e.id FROM groups g
    JOIN event_groups eg ON eg.group_id = g.id
    JOIN events e ON e.id = eg.event_id
   WHERE NOT e.is_private
     AND g.deleted_at IS NULL
     AND g.privacy_level = 'public_group'
     AND (g.parent_id IS NULL OR g.audience = 'open'
          OR app_user_in_group(g.parent_id, nullif(current_setting('app.user_id', true), '')::bigint))
  UNION
  SELECT e.id FROM event_rsvps r
    JOIN events e ON e.id = r.event_id
   WHERE r.user_id = nullif(current_setting('app.user_id', true), '')::bigint
     AND r.status IN ('going', 'interested')
     AND NOT e.is_private
     AND app_event_is_public(e.id);
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app_viewer_event_ids() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_viewer_event_ids() TO theta_app;--> statement-breakpoint

-- The parenthesised `(SELECT …)` is what makes each set a once-per-statement
-- SubPlan instead of a per-row call.
ALTER POLICY posts_all ON posts USING (
  CASE WHEN container_type = 'event'
    THEN container_id IN (SELECT app_viewer_event_ids())
    ELSE group_id IN (SELECT app_viewer_content_group_ids())
  END
);
