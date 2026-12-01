-- A DELETED ACCOUNT'S FILES LEAVE THE DOCUMENTS TAB TOO — OSO-1143.
--
-- A file attached to a post can now be filed in the group's documents by
-- whoever may publish there, so a document's `uploaded_by_id` (the person who
-- filed it) is no longer always the person whose file it is. Deleting an
-- account removed only the documents the account FILED, and a document filed
-- by somebody else kept the deleted person's upload referenced, so the
-- nightly purge never took it: "Their files are removed" (DELETE /me) was no
-- longer true.
--
-- app_delete_account: 0108's body, with the documents step widened to the
-- documents whose upload is theirs.
--
-- The same holds for one post (OSO-696): an author who deletes their own post
-- or comment has its attachments erased, and a document somebody else filed
-- from them would keep the file. app_scrub_author_deleted_post: 0062's body,
-- with those documents deleted alongside the attachments.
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
  -- Their own files on the shelf, including the ones somebody else filed
  -- there from their posts (OSO-1143): the document keeps the upload alive,
  -- and the nightly purge only takes what nothing references.
  DELETE FROM documents
   WHERE uploaded_by_id = p_user_id
      OR upload_id IN (SELECT id FROM uploads WHERE user_id = p_user_id);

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

CREATE OR REPLACE FUNCTION app_scrub_author_deleted_post(p_post_id bigint)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  UPDATE posts
     SET body_raw = '',
         body_html = '',
         body_blocks = '[]'::jsonb,
         title = NULL,
         dismissed_link_preview_url = NULL
   WHERE id = p_post_id
     AND deleted_at IS NOT NULL
     AND deleted_by_id = author_id;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  -- Somebody else's filing of these files in the group's documents
  -- (OSO-1143) goes with them, or it would keep them alive past the erase.
  -- The author's own filing stays: putting it on the shelf was their act.
  DELETE FROM documents d
   WHERE d.upload_id IN (SELECT upload_id FROM post_attachments WHERE post_id = p_post_id)
     AND d.uploaded_by_id IS DISTINCT FROM (SELECT author_id FROM posts WHERE id = p_post_id);
  DELETE FROM post_attachments WHERE post_id = p_post_id;
  DELETE FROM post_mentions WHERE post_id = p_post_id;
  DELETE FROM polls WHERE post_id = p_post_id;

  UPDATE notifications
     SET data = data - 'excerpt'
   WHERE post_id = p_post_id
     AND data ? 'excerpt';
  UPDATE notifications
     SET data = data - 'topic_title'
   WHERE root_post_id = p_post_id
     AND data ? 'topic_title';
END
$$;
