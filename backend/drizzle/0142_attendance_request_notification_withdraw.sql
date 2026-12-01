-- ===========================================================================
-- A REQUEST ANSWERED OR WITHDRAWN TAKES ITS NOTIFICATION WITH IT — OSO-1305
--
-- "Ane, Bo og 3 andre anmoder om at deltage i «Sommerfest»" is one bell row
-- per (event, type): the list collapses every `eventAttendanceRequested`
-- (1029) row an organiser has for the event, whatever became of the request.
-- So people already approved, declined or gone from the list were still named
-- as asking. Now the row goes when the request stops pending.
--
-- The same wall as 0139, passed the same way: the rows belong to the
-- ORGANISERS, `notifications` is owner-only (drizzle/0004), and the request
-- that settles it is the DECIDER's or the REQUESTER's. So a SECURITY DEFINER
-- function, as narrow as the case: type 1029 only, this event only, the given
-- requesters only, and only where that requester holds NO pending request on
-- the event any more. That last check is the function's own, so whatever a
-- caller passes, it can never remove the notification of a request that is
-- still waiting; a stale row is all it can touch.
--
-- The recipients are the event's creator and every co-editor row (in force or
-- not), which keeps the delete on the `user_id` indexes.
--
-- Returns the organisers who lost an UNREAD row: their badge moved, and the
-- caller syncs it after commit (`badge-sync.ts`). Read rows go too.
--
-- Expand-only: a new function, nothing an older pod calls is changed.
-- ===========================================================================

CREATE OR REPLACE FUNCTION app_withdraw_attendance_request_notifications(
  p_event_id bigint,
  p_requester_ids bigint[]
)
RETURNS SETOF bigint
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  WITH organisers AS (
    SELECT e.author_id AS user_id FROM events e
     WHERE e.id = p_event_id AND e.author_id IS NOT NULL
    UNION
    SELECT ee.user_id FROM event_editors ee WHERE ee.event_id = p_event_id
  ), gone AS (
    DELETE FROM notifications n
     WHERE n.user_id IN (SELECT o.user_id FROM organisers o)
       AND n.notification_type = 1029
       AND n.data->>'event_id' = p_event_id::text
       AND n.actor_id = ANY (p_requester_ids)
       AND NOT EXISTS (
         SELECT 1 FROM event_rsvps r
          WHERE r.event_id = p_event_id
            AND r.user_id = n.actor_id
            AND r.status = 'requested')
    RETURNING n.user_id, n.read
  )
  SELECT DISTINCT g.user_id FROM gone g WHERE NOT g.read;
$$;--> statement-breakpoint

COMMENT ON FUNCTION app_withdraw_attendance_request_notifications(bigint, bigint[]) IS
  'Delete the organisers'' "asks to attend" notifications (1029) for this event from these requesters, '
  'where the request no longer pends (a no-op for one that does). SECURITY DEFINER because notifications '
  'are owner-only and the rows belong to the organisers. Returns who lost an unread row. OSO-1305.';--> statement-breakpoint

REVOKE ALL ON FUNCTION app_withdraw_attendance_request_notifications(bigint, bigint[]) FROM PUBLIC;--> statement-breakpoint

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'theta_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION app_withdraw_attendance_request_notifications(bigint, bigint[]) TO theta_app';
  END IF;
END $$;
