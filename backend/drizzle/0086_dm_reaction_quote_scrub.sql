-- ===========================================================================
-- A DELETED MESSAGE'S WORDS LEAVE THE REACTION PUSHES THAT QUOTE IT TOO
-- ===========================================================================
--
-- OSO-950: a reaction on a message (type 1016 with `reaction`) now stores the
-- reacted message's excerpt, so the push can say "Reagerede 👍 på «…»". That
-- row's ACTOR is the reactor and its RECIPIENT is the message's author, so the
-- 0053/0062 match — `actor_id = the author` — never finds it, and deleting
-- the message left its words in the author's notifications (and their data
-- export).
--
-- The one change: a row that names the message by `message_id` is scrubbed
-- whoever its actor is. Only a new-message row (actor = the author) and a
-- reaction row can carry that id, and both quote this message. The fallback
-- for rows written before `message_id` existed keeps its author match: those
-- are found by what they quote, and only the author's own rows may be.
--
-- EXPAND-SAFE: same signature, same return type; the previous build calls it
-- identically.
-- ===========================================================================

CREATE OR REPLACE FUNCTION app_scrub_deleted_message(p_message_id bigint, p_excerpt text)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_conversation_id bigint;
  v_author_id bigint;
  v_edited boolean;
BEGIN
  UPDATE messages
     SET body_raw = '',
         body_html = '',
         body_blocks = '[]'::jsonb
   WHERE id = p_message_id
     AND deleted_at IS NOT NULL
     AND kind = 'regular'
  RETURNING conversation_id, author_id, edited_at IS NOT NULL
       INTO v_conversation_id, v_author_id, v_edited;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  DELETE FROM message_attachments WHERE message_id = p_message_id;

  UPDATE notifications
     SET data = data - 'excerpt'
   WHERE notification_type = 1016 -- theta_direct_message
     AND data->>'conversation_id' = v_conversation_id::text
     AND data ? 'excerpt'
     AND (data->>'message_id' = p_message_id::text
          OR (actor_id = v_author_id
              AND NOT data ? 'message_id'
              AND (v_edited
                   OR (coalesce(p_excerpt, '') <> ''
                       AND data->>'excerpt' = p_excerpt))));
END
$$;
