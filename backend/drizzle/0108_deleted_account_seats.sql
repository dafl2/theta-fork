ALTER TABLE "conversation_participants" ALTER COLUMN "user_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "conversation_participants" ADD CONSTRAINT "conversation_participants_nameless_left" CHECK ("conversation_participants"."user_id" IS NOT NULL OR "conversation_participants"."state" = 'left') NOT VALID;--> statement-breakpoint

-- A DELETED ACCOUNT LEAVES A NAMELESS SEAT IN ITS 1:1s.
--
-- Until now a deleted account's seats went with its users row (ON DELETE
-- CASCADE), so the other person in a 1:1 was left alone in it — which reads as
-- a conversation with yourself. The seat now stays: no person (`user_id`
-- NULL, so no name and no face is kept), `left`, as if they had walked out.
-- The CHECK above keeps a nameless seat from ever being anything but `left`.
--
-- app_delete_account — 0093's body, with one step added: the 1:1 seats are
-- made nameless before the delete, so they are not cascaded. A 1:1 is a
-- conversation that is no group's chat and has had exactly two seats.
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

  DELETE FROM posts
   WHERE container_type = 'event'
     AND container_id IN (SELECT id FROM events WHERE author_id = p_user_id);
  DELETE FROM events WHERE author_id = p_user_id;
  DELETE FROM documents WHERE uploaded_by_id = p_user_id;

  UPDATE posts
     SET deleted_at = coalesce(deleted_at, now()),
         deleted_by_id = author_id
   WHERE author_id = p_user_id;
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
$$;--> statement-breakpoint

-- THE 1:1s ALREADY EMPTIED BY A DELETED ACCOUNT get their nameless seat now: a
-- conversation that is no group's chat with ONE seat left. Before this release
-- a conversation with yourself could not be started, so every such thread had
-- a second person, whose account has since been deleted.
INSERT INTO conversation_participants (conversation_id, user_id, state, state_changed_at, left_at)
SELECT c.id, NULL, 'left', now(), now()
  FROM conversations c
 WHERE c.group_id IS NULL
   AND (SELECT count(*) FROM conversation_participants s WHERE s.conversation_id = c.id) = 1;
--> statement-breakpoint

-- THE CHECK, PROVED LAST. Added NOT VALID above, so adding it did not hold a
-- lock on conversation_participants while every row was read; validating it
-- here reads them under a lock that lets writes through.
ALTER TABLE "conversation_participants" VALIDATE CONSTRAINT "conversation_participants_nameless_left";
