-- The events the viewer reaches THROUGH A GROUP: every event hung off a group
-- whose content the viewer may see (`groupVisible` in src/db/visibility.ts;
-- `app_can_see_group_content` is the per-group twin), as ONE set per
-- statement.
--
-- WHY (2026-12-07, launch evening): `eventListed`'s "through any group" arm
-- read `event_groups` inline, under that table's RLS policy
-- (`app_can_see_event(event_id) OR app_event_is_public(event_id)`, 0102). The
-- planner hashed the arm, so the policy ran on EVERY row of `event_groups`,
-- about 0.8 ms a row: 450 ms of a 2.2 s event list. A definer read of the
-- same rows answers the same question: for a group the viewer can see, the
-- policy's own `app_can_see_event` group arm already admits the row, and the
-- arm is only asked about events that are not private.
--
-- THE VIEWER IS AN ARGUMENT, not the session's `app.user_id`: the caller's
-- `viewerId` is not always the session's. `publiclyVisibleEvents` asks the
-- ANONYMOUS question (NULL) inside a signed-in viewer's transaction. NULL
-- gives the public arm alone, as `groupVisible(…, null)` does. What it
-- reveals about a given user is what `app_user_in_group(bigint, bigint)`
-- already answers to theta_app.
--
-- The parenthesised `(SELECT app_group_event_ids(…))` at the call site is
-- what makes it a once-per-statement SubPlan, as in 0168.
CREATE OR REPLACE FUNCTION app_group_event_ids(p_user_id bigint)
  RETURNS SETOF bigint
  LANGUAGE sql STABLE PARALLEL SAFE SECURITY DEFINER
  SET search_path = public, pg_temp
  ROWS 500
AS $$
  SELECT eg.event_id
    FROM event_groups eg
    JOIN groups g ON g.id = eg.group_id
   WHERE (g.deleted_at IS NULL
          AND g.privacy_level = 'public_group'
          AND (g.parent_id IS NULL OR g.audience = 'open'
               OR app_user_in_group(g.parent_id, p_user_id)))
      OR eg.group_id IN (
           SELECT em.group_id FROM effective_memberships em
            WHERE em.user_id = p_user_id
              AND em.is_content_visible)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app_group_event_ids(bigint) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION app_group_event_ids(bigint) TO theta_app;
