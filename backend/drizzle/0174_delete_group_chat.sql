-- ===========================================================================
-- A GROUP'S CHAT CAN BE DELETED AGAIN (OSO-1693)
-- ===========================================================================
--
-- Until now a group's chat (OSO-1016, 0097) was on for good once on. A member
-- who ticked "Gruppechat" while creating a group by mistake had no way back.
-- `app_delete_group_chat` deletes the conversation; messages, seats, calls and
-- a Messenger import go with it by their ON DELETE CASCADE, and the pictures'
-- uploads, unreferenced, are reaped by the usual sweep. Turning the chat on
-- again later makes a new, empty one.
--
-- WHO: the same as `app_create_group_chat` — a group admin with an active
-- membership. The route checks this too; it is repeated here because the
-- function is SECURITY DEFINER.
--
-- NOT WHILE A REPORT WAITS. `dm_reports.conversation_id` cascades too, and a
-- pending report is somebody waiting for an answer, an illegal-content one
-- included (which a group admin cannot even see). So a pending report on the
-- chat refuses the delete; handled reports go with it. The chat's row is
-- locked FOR UPDATE before the check: a report being filed holds a KEY SHARE
-- lock on it (its foreign key) until it commits, so the check waits for it
-- and sees it, and a report filed after the check fails on the missing chat
-- rather than vanishing in the cascade.
--
-- NOT DURING A CALL. `calls` cascades as well, and a call still ringing or
-- running would lose its row while its room and the people in it stay up,
-- never told it ended.
--
-- Answers 'deleted', 'none' (there was no chat), 'reported' or 'in_call'. The
-- same advisory lock as creating, so a delete and a create take turns.
--
-- Expand-only: a new function.

CREATE OR REPLACE FUNCTION app_delete_group_chat(p_group_id bigint) RETURNS text
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
DECLARE
  chat bigint;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('group_chat:' || p_group_id::text, 0));

  PERFORM app_assert_group_admin(p_group_id);
  IF NOT EXISTS (SELECT 1 FROM memberships m
                  WHERE m.group_id = p_group_id AND m.user_id = app_current_user_id()
                    AND m.status = 'active') THEN
    RAISE EXCEPTION 'app_delete_group_chat: not a member' USING ERRCODE = '42501';
  END IF;

  SELECT c.id INTO chat FROM conversations c WHERE c.group_id = p_group_id FOR UPDATE;
  IF chat IS NULL THEN
    RETURN 'none';
  END IF;
  IF EXISTS (SELECT 1 FROM dm_reports r
              WHERE r.conversation_id = chat AND r.status = 'pending') THEN
    RETURN 'reported';
  END IF;
  IF EXISTS (SELECT 1 FROM calls k WHERE k.conversation_id = chat AND k.state <> 'ended') THEN
    RETURN 'in_call';
  END IF;

  DELETE FROM conversations WHERE id = chat;
  RETURN 'deleted';
END
$$;--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app_delete_group_chat(bigint) FROM PUBLIC;--> statement-breakpoint

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'theta_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION app_delete_group_chat(bigint) TO theta_app';
  END IF;
END $$;
