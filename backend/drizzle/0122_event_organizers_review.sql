-- ===========================================================================
-- EVENT ORGANIZERS, REVIEW ROUND 1 (OSO-1228)
-- ===========================================================================
--
-- Function bodies only; no shape changes. Safe for the rolling deploy.

-- ── app_sync_event_cards: the admin who moves an event out of their group ──
-- The function re-checks its caller AFTER the route has changed the event's
-- groups. An organizer who is an admin of the group the event is LEAVING (and
-- of none it stays in) was refused, because the check no longer found them in
-- `event_groups`, so moving an event out of your own group was a 403.
--
-- So the check is asked of the groups as they were: `replaceEventGroups` calls
-- this function (cards-only, no body) BEFORE it touches `event_groups`, and a
-- caller who passes is remembered for the rest of the transaction in
-- `app.event_cards_caller` ('<event>:<user>', transaction-local, the same
-- mechanism as `app.user_id`). The call after the write admits them on that.
-- An earlier arm, "an admin of a group still holding a live card", is gone: it
-- missed a group with no card (a private event's public group, a retired card)
-- and is subsumed.
--
-- The group arm counts LIVE groups only: `app_is_group_admin` still answers for
-- a soft-deleted group, whose admins organize nothing (review round 2).
--
-- An event with no card at all (made before 0119, or never announced) returns
-- before the check, because every step below would be a no-op for it. 0121's
-- body otherwise.
CREATE OR REPLACE FUNCTION app_sync_event_cards(
  p_event_id bigint,
  p_body_raw text,
  p_body_html text,
  p_body_blocks jsonb,
  p_created boolean
) RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_me bigint := app_current_user_id();
  v_groups bigint[];
BEGIN
  -- An event that never had a card and is not being created has nothing to
  -- write or retire: every step below is a no-op for it.
  IF NOT p_created AND NOT EXISTS (SELECT 1 FROM posts np WHERE np.event_id = p_event_id) THEN
    RETURN;
  END IF;

  IF v_me IS NULL OR NOT EXISTS (
    SELECT 1 FROM events e
     WHERE e.id = p_event_id
       AND (e.author_id = v_me
            OR EXISTS (SELECT 1 FROM event_groups eg
                         JOIN groups ag ON ag.id = eg.group_id AND ag.deleted_at IS NULL
                        WHERE eg.event_id = e.id AND app_is_group_admin(eg.group_id))
            OR EXISTS (SELECT 1 FROM app_event_editor_ids(e.id) ed WHERE ed.user_id = v_me)
            OR current_setting('app.event_cards_caller', true) = p_event_id || ':' || v_me)
  ) THEN
    RAISE EXCEPTION 'not an editor of event %', p_event_id
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM set_config('app.event_cards_caller', p_event_id || ':' || v_me, true);

  v_groups := ARRAY(
    SELECT eg.group_id
      FROM event_groups eg
      JOIN events e ON e.id = eg.event_id
      JOIN groups g ON g.id = eg.group_id
     WHERE eg.event_id = p_event_id
       AND e.deleted_at IS NULL
       AND g.deleted_at IS NULL
       AND (NOT e.is_private OR g.privacy_level <> 'public_group'));

  UPDATE posts
     SET deleted_at = now()
   WHERE event_id = p_event_id
     AND deleted_at IS NULL
     AND NOT (group_id = ANY (v_groups));

  IF p_body_raw IS NULL THEN
    RETURN;
  END IF;

  IF NOT p_created THEN
    UPDATE posts
       SET body_raw = p_body_raw, body_html = p_body_html,
           body_blocks = p_body_blocks, edited_at = now()
     WHERE event_id = p_event_id
       AND deleted_at IS NULL;
  END IF;

  IF p_created OR EXISTS (SELECT 1 FROM posts a WHERE a.event_id = p_event_id) THEN
    INSERT INTO posts (container_type, container_id, group_id, author_id,
                       body_raw, body_html, body_blocks, event_id,
                       bumped_at, published_at)
    SELECT 'group', el.group_id, el.group_id, e.author_id,
           p_body_raw, p_body_html, p_body_blocks, e.id, now(), now()
      FROM unnest(v_groups) AS el(group_id)
      JOIN events e ON e.id = p_event_id
     WHERE NOT EXISTS (
       SELECT 1 FROM posts c
        WHERE c.event_id = p_event_id AND c.group_id = el.group_id
          AND c.deleted_at IS NULL);
  END IF;
END
$$;--> statement-breakpoint

-- ── app_delete_account: a group's event outlives its creator ───────────────
-- 0109's body, with two changes. An event a live group organizes
-- (`host_group_id`) is no longer deleted with the account that created it: it
-- stays, creatorless (`events.author_id` is ON DELETE SET NULL), with its
-- RSVPs, its discussion and its feed cards. The creator's own comments in that
-- discussion follow the rule every post of theirs follows: a "slettet"
-- placeholder. An event whose organizing group is deleted is the creator's
-- again, and goes as before.
CREATE OR REPLACE FUNCTION app_delete_account(p_user_id bigint)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_root bigint;
  v_conversations bigint[];
BEGIN
  IF p_user_id IS NULL OR p_user_id IS DISTINCT FROM app_current_user_id() THEN
    RAISE EXCEPTION 'app_delete_account: an account may only delete itself';
  END IF;

  -- Their events go, except the ones a live GROUP organizes (OSO-1228): those
  -- are the group's, and stay with `author_id` nulled by the users FK below.
  DELETE FROM posts
   WHERE container_type = 'event'
     AND container_id IN (
       SELECT e.id FROM events e
        WHERE e.author_id = p_user_id
          AND NOT EXISTS (SELECT 1 FROM groups hg
                           WHERE hg.id = e.host_group_id AND hg.deleted_at IS NULL));
  DELETE FROM events e
   WHERE e.author_id = p_user_id
     AND NOT EXISTS (SELECT 1 FROM groups hg
                      WHERE hg.id = e.host_group_id AND hg.deleted_at IS NULL);
  -- Their own files on the shelf, including the ones somebody else filed
  -- there from their posts (OSO-1143): the document keeps the upload alive,
  -- and the nightly purge only takes what nothing references.
  DELETE FROM documents
   WHERE uploaded_by_id = p_user_id
      OR upload_id IN (SELECT id FROM uploads WHERE user_id = p_user_id);

  -- A surviving event's feed cards (posts.event_id, 0119) are written under
  -- its creator's name but are the event's: they stay up. Every events row
  -- still theirs at this point is one that survives.
  UPDATE posts
     SET deleted_at = coalesce(deleted_at, now()),
         deleted_by_id = author_id
   WHERE author_id = p_user_id
     AND (event_id IS NULL
          OR event_id NOT IN (SELECT id FROM events WHERE author_id = p_user_id));
  UPDATE moderation_flags
     SET snapshot_title = NULL,
         snapshot_body_html = NULL
   WHERE post_id IN (SELECT id FROM posts WHERE author_id = p_user_id);
  PERFORM app_scrub_author_deleted_post(id) FROM posts WHERE author_id = p_user_id;

  FOR v_root IN
    WITH RECURSIVE up AS (
      SELECT parent_id AS id FROM posts
       WHERE author_id = p_user_id AND parent_id IS NOT NULL
      UNION
      SELECT p.parent_id FROM posts p JOIN up ON p.id = up.id
       WHERE p.parent_id IS NOT NULL
    )
    SELECT up.id FROM up JOIN posts r ON r.id = up.id WHERE r.parent_id IS NULL
  LOOP
    UPDATE posts
       SET reply_count = (
         WITH RECURSIVE thread AS (
           SELECT c.id FROM posts c
            WHERE c.parent_id = v_root AND c.deleted_at IS NULL
              AND c.published_at IS NOT NULL
           UNION ALL
           SELECT c.id FROM posts c JOIN thread t ON c.parent_id = t.id
            WHERE c.deleted_at IS NULL AND c.published_at IS NOT NULL
         )
         SELECT count(*)::int FROM thread)
     WHERE id = v_root;
  END LOOP;

  UPDATE messages
     SET deleted_at = now()
   WHERE author_id = p_user_id
     AND kind = 'regular'
     AND deleted_at IS NULL;
  PERFORM app_scrub_deleted_message(id)
     FROM messages
    WHERE author_id = p_user_id AND kind = 'regular';
  UPDATE notifications
     SET data = data - 'excerpt'
   WHERE actor_id = p_user_id
     AND notification_type = 1016 -- theta_direct_message
     AND data ? 'excerpt';

  UPDATE broadcasts SET title = NULL, body_raw = '' WHERE author_id = p_user_id;

  UPDATE uploads SET reap_after = now()
   WHERE user_id = p_user_id AND reap_after IS DISTINCT FROM 'infinity';

  -- Read BEFORE the delete: the seats cascade with the users row.
  SELECT array_agg(conversation_id) INTO v_conversations
    FROM conversation_participants WHERE user_id = p_user_id;

  -- A 1:1 KEEPS THIS SEAT, NAMELESS AND LEFT: the person still in it is then
  -- talking to "Slettet bruger", who has left, not to themselves. Every other
  -- seat cascades as before.
  UPDATE conversation_participants cp
     SET user_id = NULL,
         state = 'left',
         state_changed_at = now(),
         left_at = coalesce(cp.left_at, now())
   WHERE cp.user_id = p_user_id
     AND EXISTS (SELECT 1 FROM conversations c
                  WHERE c.id = cp.conversation_id AND c.group_id IS NULL)
     AND (SELECT count(*) FROM conversation_participants s
           WHERE s.conversation_id = cp.conversation_id) = 2;

  DELETE FROM users WHERE id = p_user_id;

  UPDATE conversations c
     SET dek_wrapped = NULL, name = NULL
   WHERE c.id = ANY (coalesce(v_conversations, '{}'::bigint[]))
     AND NOT EXISTS (SELECT 1 FROM conversation_participants cp JOIN users u ON u.id = cp.user_id
                      WHERE cp.conversation_id = c.id AND NOT u.is_bot);
  UPDATE messages m
     SET action_text = NULL
   WHERE m.conversation_id = ANY (coalesce(v_conversations, '{}'::bigint[]))
     AND m.action_text IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM conversation_participants cp JOIN users u ON u.id = cp.user_id
                      WHERE cp.conversation_id = m.conversation_id AND NOT u.is_bot);
END
$$;
