-- ===========================================================================
-- DM ENCRYPTION, RELEASE A — scrub by message id; crypto-shred on deletion
-- (theta-internal/plans/superpowers/specs/2026-09-25-dm-encryption-design.md §1, §3; the plan
-- calls this 0068 — main had taken every number up to 0091 when it landed)
-- ===========================================================================
--
-- 1. app_scrub_deleted_message(p_message_id) — NO EXCERPT ARGUMENT.
--
-- 0053/0062 matched a notification written before `message_id` existed by
-- the plaintext excerpt it QUOTES. Excerpts are sealed now (random nonce),
-- so no two are equal and nothing can match by text. A row that names its
-- message is scrubbed by id; a row that names none loses its excerpt when
-- its author deletes any message in that conversation — the over-scrub 0053
-- already chose for edited messages ("a bell row losing its preview is the
-- cheap side of that trade"). The DM backfill stamps `message_id` on those
-- old rows where the plaintext excerpt identifies the message, so this arm
-- shrinks to the rows it could not match.
--
-- INCLUDES OSO-950's CHANGE (0086_dm_reaction_quote_scrub.sql): a row that
-- names the message by `message_id` is scrubbed WHOEVER ITS ACTOR IS. A
-- reaction row (type 1016 with `reaction`) quotes the reacted message, its
-- actor is the reactor and its recipient the author, so an `actor_id =
-- author` match would leave the quote behind. Only the fallback for rows
-- naming no message keeps the author match.
CREATE OR REPLACE FUNCTION app_scrub_deleted_message(p_message_id bigint)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_conversation_id bigint;
  v_author_id bigint;
BEGIN
  UPDATE messages
     SET body_raw = '',
         body_html = '',
         body_blocks = '[]'::jsonb
   WHERE id = p_message_id
     AND deleted_at IS NOT NULL
     AND kind = 'regular'
  RETURNING conversation_id, author_id
       INTO v_conversation_id, v_author_id;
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
          OR (actor_id = v_author_id AND NOT data ? 'message_id'));
END
$$;--> statement-breakpoint

COMMENT ON FUNCTION app_scrub_deleted_message(bigint) IS
  'Erase the words of a deleted message: body, attachments and the excerpt in '
  'its recipients'' notifications (by message_id, whoever the actor — a '
  'reaction row quotes it too, OSO-950; a notification naming no message loses '
  'its excerpt if its author wrote this one). SECURITY DEFINER because the '
  'notifications belong to their recipients. OSO-696, DM encryption.';--> statement-breakpoint

REVOKE ALL ON FUNCTION app_scrub_deleted_message(bigint) FROM PUBLIC;--> statement-breakpoint

-- 2. The two-argument form stays for the PREVIOUS build, which keeps calling
-- it for the length of the rolling deploy (AGENTS.md rule 4). It ignores
-- the excerpt. Release B drops it.
CREATE OR REPLACE FUNCTION app_scrub_deleted_message(p_message_id bigint, p_excerpt text)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  PERFORM app_scrub_deleted_message(p_message_id);
END
$$;--> statement-breakpoint

-- 3. app_delete_account — 0060's body, with two changes: the one-argument
-- scrub, and CRYPTO-SHREDDING. A conversation in which no PERSON holds a seat
-- any more (every human participant deleted their account; a seat survives
-- LEAVING, so "left" still counts as remaining) loses its key and its name.
-- Without `dek_wrapped` nothing sealed in it can be opened again. A group
-- bot's seat does not count: a bot never deletes its account, so counting it
-- would keep a member's conversation with it readable forever.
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

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'theta_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION app_scrub_deleted_message(bigint) TO theta_app';
  END IF;
END $$;
