-- ===========================================================================
-- UNDOING AN IMPORT KEEPS EVERY SEAT'S PLACE IN THE CHAT (OSO-1016)
-- ===========================================================================
--
-- An import may now land in a chat already written in, so a seat's read
-- marker can be one of the imported messages. Deleted, `ON DELETE SET NULL`
-- emptied it, and the chat's own messages all read unread again. The marker
-- steps back to the newest message that stays, at or before it.
--
-- EXPAND-ONLY: the same function, same signature, replaced (its grants stay).

CREATE OR REPLACE FUNCTION app_messenger_import_undo(p_import_id bigint)
RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  imp messenger_imports%ROWTYPE;
BEGIN
  SELECT * INTO imp FROM messenger_imports WHERE id = p_import_id FOR UPDATE;
  IF NOT FOUND OR imp.status <> 'done' THEN
    RAISE EXCEPTION 'app_messenger_import_undo: nothing to undo' USING ERRCODE = 'P0002';
  END IF;
  PERFORM app_assert_group_admin(imp.group_id);

  UPDATE conversation_participants cp
     SET last_read_message_id = (
           SELECT max(m.id) FROM messages m
            WHERE m.conversation_id = imp.conversation_id
              AND m.import_id IS DISTINCT FROM p_import_id
              AND m.id <= cp.last_read_message_id)
   WHERE cp.conversation_id = imp.conversation_id
     AND cp.last_read_message_id IN (SELECT id FROM messages WHERE import_id = p_import_id);
  DELETE FROM messages WHERE import_id = p_import_id;
  -- The commit raised every seat's activity dot (finishImportForJob); with the
  -- messages gone it would mark an empty chat unread.
  UPDATE conversation_participants SET has_unseen_activity = false
   WHERE conversation_id = imp.conversation_id;
  UPDATE conversations c
     SET last_message_at = coalesce(
           (SELECT max(m.created_at) FROM messages m
             WHERE m.conversation_id = c.id AND m.deleted_at IS NULL),
           c.created_at),
         updated_at = now()
   WHERE c.id = imp.conversation_id;
  UPDATE messenger_imports SET status = 'undone', undone_at = now(), updated_at = now()
   WHERE id = p_import_id;
END
$$;
