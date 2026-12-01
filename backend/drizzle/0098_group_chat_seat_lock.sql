-- ===========================================================================
-- THE GROUP CHAT'S SEATS, SERIALISED AGAINST ITS CREATION (OSO-1030)
-- ===========================================================================
--
-- 0097 seats members from two sides: `app_create_group_chat` seats the
-- memberships active in its snapshot, the trigger seats a membership if the
-- chat is in its own. A membership changing in the instant the chat is
-- created is seen by neither — an approved member left without a seat, or an
-- expelled one keeping theirs — until the membership changes again.
--
-- A PER-GROUP ADVISORY LOCK, held to commit: the creation takes it
-- exclusively, the trigger shared (so memberships never wait on each other).
-- Whichever side comes second waits for the first to commit, and under READ
-- COMMITTED its NEXT statement sees what the first wrote — so each side takes
-- the lock in a statement of its own, BEFORE the one that reads the other's
-- rows. `FOR SHARE` on the memberships would not do: it cannot lock a row the
-- creation cannot see yet.
--
-- ONE KNOWN DEADLOCK, ACCEPTED: a hard delete (`app_delete_account`'s DELETE
-- FROM users, `deleteGroup`) cascades to memberships, whose trigger waits for
-- the shared lock while the creation's seat INSERT waits on that deleted
-- row's FK lock. Postgres aborts one side with 40P01 and it can be retried;
-- it needs a deletion in the same instant as a once-per-group chat creation.
--
-- Bodies only — 0097's signatures, so the previous build is unaffected.

CREATE OR REPLACE FUNCTION app_sync_group_chat_seat() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
DECLARE
  chat bigint;
BEGIN
  IF TG_OP <> 'INSERT' AND (
       TG_OP = 'DELETE' OR NEW.status <> 'active'
       OR NEW.user_id <> OLD.user_id OR NEW.group_id <> OLD.group_id) THEN
    PERFORM pg_advisory_xact_lock_shared(hashtextextended('group_chat:' || OLD.group_id::text, 0));
    SELECT c.id INTO chat FROM conversations c WHERE c.group_id = OLD.group_id;
    IF chat IS NOT NULL THEN
      DELETE FROM conversation_participants
       WHERE conversation_id = chat AND user_id = OLD.user_id;
    END IF;
  END IF;

  IF TG_OP <> 'DELETE' AND NEW.status = 'active' THEN
    PERFORM pg_advisory_xact_lock_shared(hashtextextended('group_chat:' || NEW.group_id::text, 0));
    SELECT c.id INTO chat FROM conversations c WHERE c.group_id = NEW.group_id;
    IF chat IS NOT NULL THEN
      INSERT INTO conversation_participants
        (conversation_id, user_id, state, state_changed_at, last_read_message_id)
      VALUES (chat, NEW.user_id, 'accepted', now(),
              (SELECT max(m.id) FROM messages m WHERE m.conversation_id = chat))
      ON CONFLICT (conversation_id, user_id) DO UPDATE
        SET state = 'accepted', left_at = NULL, state_changed_at = now();
    END IF;
  END IF;
  RETURN NULL;
END
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION app_create_group_chat(p_group_id bigint) RETURNS bigint
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
DECLARE
  chat bigint;
BEGIN
  -- First, so the checks below also read after a concurrent expulsion.
  PERFORM pg_advisory_xact_lock(hashtextextended('group_chat:' || p_group_id::text, 0));

  PERFORM app_assert_group_admin(p_group_id);
  IF NOT EXISTS (SELECT 1 FROM memberships m
                  WHERE m.group_id = p_group_id AND m.user_id = app_current_user_id()
                    AND m.status = 'active') THEN
    RAISE EXCEPTION 'app_create_group_chat: not a member' USING ERRCODE = '42501';
  END IF;

  -- NO NAME OF ITS OWN: the group's name is its title (the serializer's
  -- `name ?? group.name`), so a renamed group retitles its chat, and nothing
  -- here is DM text a sealed-names release (0092) would have to seal.
  INSERT INTO conversations (created_by_id, group_id)
  SELECT app_current_user_id(), g.id
    FROM groups g WHERE g.id = p_group_id AND g.deleted_at IS NULL
  ON CONFLICT (group_id) WHERE group_id IS NOT NULL DO NOTHING
  RETURNING id INTO chat;

  IF chat IS NULL THEN
    SELECT c.id INTO chat FROM conversations c WHERE c.group_id = p_group_id;
    RETURN chat;
  END IF;

  INSERT INTO conversation_participants (conversation_id, user_id, state, state_changed_at)
  SELECT chat, m.user_id, 'accepted', now()
    FROM memberships m
   WHERE m.group_id = p_group_id AND m.status = 'active'
  ON CONFLICT (conversation_id, user_id) DO NOTHING;
  RETURN chat;
END
$$;
