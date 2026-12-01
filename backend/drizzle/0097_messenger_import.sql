-- ===========================================================================
-- A GROUP'S OWN CHAT, AND SEEDING IT FROM A MESSENGER EXPORT (OSO-1016)
-- ===========================================================================
--
-- Spec: theta-internal/plans/superpowers/specs/2026-10-12-messenger-import.md. A group gets
-- ONE conversation of its own, its active members its participants — any
-- group, turned on by an admin (core, routes/v1/group-chat.ts). Its admins may
-- seed it — once, while it is empty — with a chat exported from Facebook
-- Messenger: that is the per-group experiment (`messenger_import`).
--
-- Everything here is EXPAND-ONLY: a nullable column and new tables, so the
-- previous build keeps running against it during a rollout.

-- ---------------------------------------------------------------------------
-- 1. The group's chat
-- ---------------------------------------------------------------------------
--
-- A conversation with a `group_id` IS that group's chat; at most one per group.
-- CASCADE: the chat is the group's, so it goes when the group row goes (groups
-- are soft-deleted in practice, which leaves it in place).

ALTER TABLE conversations ADD COLUMN IF NOT EXISTS group_id bigint
  CONSTRAINT conversations_group_id_groups_id_fk REFERENCES groups(id) ON DELETE CASCADE;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS conversations_group_id_key
  ON conversations (group_id) WHERE group_id IS NOT NULL;--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 2. Membership IS the seat
-- ---------------------------------------------------------------------------
--
-- A TRIGGER, NOT APPLICATION CODE: a membership becomes or stops being active
-- on a dozen paths (join, approval, the three kinds of invitation, expel, ban,
-- the temp-ban sweep, leaving, account deletion), and a seat that drifts from
-- the membership is either a member locked out of their group's chat or —
-- worse — somebody expelled who can still read it.
--
-- LOSING THE MEMBERSHIP DELETES THE SEAT rather than marking it `left`:
-- `app_is_participant` asks only whether a row exists, so a `left` seat would
-- keep read access to everything said after they were removed. Their messages
-- stay; `messages.author_id` points at the user, not at the seat.
--
-- A NEWCOMER'S SEAT STARTS READ UP TO THE NEWEST MESSAGE: joining a group whose
-- chat holds ten years of imported history must not arrive as 30,000 unread.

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
    SELECT c.id INTO chat FROM conversations c WHERE c.group_id = OLD.group_id;
    IF chat IS NOT NULL THEN
      DELETE FROM conversation_participants
       WHERE conversation_id = chat AND user_id = OLD.user_id;
    END IF;
  END IF;

  IF TG_OP <> 'DELETE' AND NEW.status = 'active' THEN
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
REVOKE EXECUTE ON FUNCTION app_sync_group_chat_seat() FROM PUBLIC;--> statement-breakpoint

DROP TRIGGER IF EXISTS memberships_group_chat_seat_trg ON memberships;--> statement-breakpoint
CREATE TRIGGER memberships_group_chat_seat_trg
  AFTER INSERT OR DELETE OR UPDATE OF user_id, group_id, status ON memberships
  FOR EACH ROW EXECUTE FUNCTION app_sync_group_chat_seat();--> statement-breakpoint

-- Creating the chat seats every active member at once. A SECURITY DEFINER
-- function because the seats are other people's rows; it re-checks what the
-- route checks (routes/v1/group-chat.ts: an admin who is an ACTIVE MEMBER — an
-- inherited parent admin would make a chat they have no seat in) so no other
-- caller can skip it. Any group may have one: the Messenger import is the
-- experiment, not the chat. Idempotent: a second call answers the chat there is.
CREATE OR REPLACE FUNCTION app_create_group_chat(p_group_id bigint) RETURNS bigint
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
DECLARE
  chat bigint;
BEGIN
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
$$;--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app_create_group_chat(bigint) FROM PUBLIC;--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 3. The import
-- ---------------------------------------------------------------------------
--
-- A DRAFT the browser fills (messages in batches, then media file by file) and
-- the admin commits; a job turns it into messages. Nothing in a draft is
-- visible to anybody but the group's admins.

CREATE TABLE IF NOT EXISTS messenger_imports (
  id              bigint PRIMARY KEY DEFAULT gen_public_id('messenger_imports'::regclass),
  group_id        bigint NOT NULL
    CONSTRAINT messenger_imports_group_id_groups_id_fk REFERENCES groups(id) ON DELETE CASCADE,
  conversation_id bigint NOT NULL
    CONSTRAINT messenger_imports_conversation_id_conversations_id_fk REFERENCES conversations(id) ON DELETE CASCADE,
  created_by_id   bigint
    CONSTRAINT messenger_imports_created_by_id_users_id_fk REFERENCES users(id) ON DELETE SET NULL,
  status          text NOT NULL DEFAULT 'draft',
  source          text NOT NULL,
  thread_key      text NOT NULL,
  title           text NOT NULL,
  message_count   integer NOT NULL DEFAULT 0,
  media_count     integer NOT NULL DEFAULT 0,
  media_bytes     bigint NOT NULL DEFAULT 0,
  error           text,
  committed_at    timestamptz,
  undone_at       timestamptz,
  expires_at      timestamptz NOT NULL DEFAULT now() + interval '7 days',
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT messenger_imports_status_check
    CHECK (status IN ('draft', 'committing', 'done', 'failed', 'undone')),
  CONSTRAINT messenger_imports_source_check
    CHECK (source IN ('facebook', 'messenger_e2ee'))
);--> statement-breakpoint
-- ONE LIVE IMPORT PER CHAT. An undone or failed one makes room for the next.
CREATE UNIQUE INDEX IF NOT EXISTS messenger_imports_live_key
  ON messenger_imports (conversation_id) WHERE status IN ('draft', 'committing', 'done');--> statement-breakpoint
CREATE INDEX IF NOT EXISTS messenger_imports_group_id_idx
  ON messenger_imports (group_id, created_at);--> statement-breakpoint

-- One row per Facebook display name. `user_id` is who it is mapped to; the
-- claim token is DERIVED (modules/auth/tokens.ts) from the row id and
-- `claim_nonce`, under the key `claim_kid` names, and only its hash is stored,
-- like every invitation token. The nonce moves each time a name is given a
-- link again, so a link handed out before a re-map never comes back to life.
CREATE TABLE IF NOT EXISTS messenger_import_authors (
  id               bigint PRIMARY KEY DEFAULT gen_public_id('messenger_import_authors'::regclass),
  import_id        bigint NOT NULL
    CONSTRAINT messenger_import_authors_import_id_messenger_imports_id_fk REFERENCES messenger_imports(id) ON DELETE CASCADE,
  name             text NOT NULL,
  user_id          bigint
    CONSTRAINT messenger_import_authors_user_id_users_id_fk REFERENCES users(id) ON DELETE SET NULL,
  claim_token_hash text,
  claim_kid        text,
  claim_nonce      integer NOT NULL DEFAULT 0,
  claimed_at       timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now()
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS messenger_import_authors_import_id_name_key
  ON messenger_import_authors (import_id, name);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS messenger_import_authors_claim_token_hash_key
  ON messenger_import_authors (claim_token_hash) WHERE claim_token_hash IS NOT NULL;--> statement-breakpoint

-- The staged, normalised messages. KEPT AFTER COMMIT with the message each
-- became: a claim or a re-map later re-derives that person's reactions from
-- here, because `message_reactions.user_id` cannot hold somebody without an
-- account.
CREATE TABLE IF NOT EXISTS messenger_import_items (
  import_id   bigint NOT NULL
    CONSTRAINT messenger_import_items_import_id_messenger_imports_id_fk REFERENCES messenger_imports(id) ON DELETE CASCADE,
  idx         integer NOT NULL,
  author_name text NOT NULL,
  sent_at     timestamptz NOT NULL,
  body        text,
  media       jsonb NOT NULL DEFAULT '[]'::jsonb,
  reactions   jsonb NOT NULL DEFAULT '[]'::jsonb,
  message_id  bigint
    CONSTRAINT messenger_import_items_message_id_messages_id_fk REFERENCES messages(id) ON DELETE SET NULL,
  CONSTRAINT messenger_import_items_pkey PRIMARY KEY (import_id, idx),
  -- DM text, sealed at rest as `messages`' is (0096 messages_text_sealed); the
  -- commit job clears it once it is a message.
  CONSTRAINT messenger_import_items_body_sealed CHECK (body IS NULL OR body = '' OR body LIKE 'dm1.%')
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS messenger_import_items_message_id_idx
  ON messenger_import_items (message_id) WHERE message_id IS NOT NULL;--> statement-breakpoint

-- The draft's uploaded files, by their path inside the export. The path is how
-- a resumed upload knows what is already done.
CREATE TABLE IF NOT EXISTS messenger_import_media (
  import_id bigint NOT NULL
    CONSTRAINT messenger_import_media_import_id_messenger_imports_id_fk REFERENCES messenger_imports(id) ON DELETE CASCADE,
  path      text NOT NULL,
  upload_id bigint NOT NULL
    CONSTRAINT messenger_import_media_upload_id_uploads_id_fk REFERENCES uploads(id) ON DELETE CASCADE,
  CONSTRAINT messenger_import_media_pkey PRIMARY KEY (import_id, path)
);--> statement-breakpoint

-- What undo deletes, and the name an unmapped author renders as. The name is
-- ON THE MESSAGE rather than joined from `messenger_import_authors` because
-- every participant reads it, and the authors table is the admins'.
ALTER TABLE messages ADD COLUMN IF NOT EXISTS import_id bigint
  CONSTRAINT messages_import_id_messenger_imports_id_fk REFERENCES messenger_imports(id) ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE messages ADD COLUMN IF NOT EXISTS imported_author_name text;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS messages_import_id_idx
  ON messages (import_id, imported_author_name) WHERE import_id IS NOT NULL;--> statement-breakpoint

GRANT SELECT, INSERT, UPDATE, DELETE ON
  messenger_imports, messenger_import_authors, messenger_import_items, messenger_import_media
  TO theta_app;--> statement-breakpoint

-- RLS: THE GROUP'S ADMINS, AND STAFF. Nobody else has a reason to read a draft,
-- and the participants read what they need off `messages`.
ALTER TABLE messenger_imports ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE messenger_imports FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS messenger_imports_admins ON messenger_imports;--> statement-breakpoint
CREATE POLICY messenger_imports_admins ON messenger_imports FOR ALL
  USING (app_is_group_admin(group_id) OR app_is_platform_admin())
  WITH CHECK (app_is_group_admin(group_id) OR app_is_platform_admin());--> statement-breakpoint

ALTER TABLE messenger_import_authors ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE messenger_import_authors FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS messenger_import_authors_admins ON messenger_import_authors;--> statement-breakpoint
CREATE POLICY messenger_import_authors_admins ON messenger_import_authors FOR ALL
  USING (EXISTS (SELECT 1 FROM messenger_imports i WHERE i.id = import_id))
  WITH CHECK (EXISTS (SELECT 1 FROM messenger_imports i WHERE i.id = import_id));--> statement-breakpoint

ALTER TABLE messenger_import_items ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE messenger_import_items FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS messenger_import_items_admins ON messenger_import_items;--> statement-breakpoint
CREATE POLICY messenger_import_items_admins ON messenger_import_items FOR ALL
  USING (EXISTS (SELECT 1 FROM messenger_imports i WHERE i.id = import_id))
  WITH CHECK (EXISTS (SELECT 1 FROM messenger_imports i WHERE i.id = import_id));--> statement-breakpoint

ALTER TABLE messenger_import_media ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE messenger_import_media FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS messenger_import_media_admins ON messenger_import_media;--> statement-breakpoint
CREATE POLICY messenger_import_media_admins ON messenger_import_media FOR ALL
  USING (EXISTS (SELECT 1 FROM messenger_imports i WHERE i.id = import_id))
  WITH CHECK (EXISTS (SELECT 1 FROM messenger_imports i WHERE i.id = import_id));--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 4. Who wrote it: mapping, claiming, re-mapping
-- ---------------------------------------------------------------------------
--
-- ONE WAY TO MOVE A NAME BETWEEN PEOPLE, used by the commit job (mapped names),
-- a claim through an invitation link, and an admin's re-map: the name's
-- messages change author and its reactions are re-derived from the staged
-- items. Not granted to anybody — only the three callers below reach it.

CREATE OR REPLACE FUNCTION app_messenger_reassign(p_author_id bigint, p_user_id bigint)
RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  a messenger_import_authors%ROWTYPE;
BEGIN
  SELECT * INTO a FROM messenger_import_authors WHERE id = p_author_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  UPDATE messages SET author_id = p_user_id, updated_at = now()
   WHERE import_id = a.import_id AND imported_author_name = a.name;

  -- The old person's copies of this name's reactions — but not one another
  -- name mapped to the same person also staged (one person, two Facebook
  -- names). A reaction they added live with the same emoji on the same
  -- imported message cannot be told apart and goes too; that is accepted.
  IF a.user_id IS NOT NULL THEN
    DELETE FROM message_reactions r
     USING messenger_import_items i, jsonb_array_elements(i.reactions) e
     WHERE i.import_id = a.import_id
       AND i.message_id = r.message_id
       AND e->>'actor' = a.name
       AND r.user_id = a.user_id
       AND r.emoji = e->>'emoji'
       AND NOT EXISTS (
         SELECT 1
           FROM messenger_import_authors a2
           JOIN messenger_import_items i2 ON i2.import_id = a2.import_id AND i2.message_id = r.message_id
           CROSS JOIN LATERAL jsonb_array_elements(i2.reactions) e2
          WHERE a2.import_id = a.import_id AND a2.id <> a.id AND a2.user_id = a.user_id
            AND e2->>'actor' = a2.name AND e2->>'emoji' = r.emoji);
  END IF;

  IF p_user_id IS NOT NULL THEN
    INSERT INTO message_reactions (message_id, user_id, emoji, created_at, updated_at)
    SELECT i.message_id, p_user_id, e->>'emoji', i.sent_at, i.sent_at
      FROM messenger_import_items i, jsonb_array_elements(i.reactions) e
     WHERE i.import_id = a.import_id
       AND i.message_id IS NOT NULL
       AND e->>'actor' = a.name
    ON CONFLICT (message_id, user_id, emoji) DO NOTHING;
  END IF;

  UPDATE messenger_import_authors SET user_id = p_user_id, updated_at = now()
   WHERE id = p_author_id;
END
$$;--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app_messenger_reassign(bigint, bigint) FROM PUBLIC;--> statement-breakpoint

-- An admin points a name at a member (or at nobody). The member must be an
-- active member of the group: a name cannot be pinned on a stranger.
CREATE OR REPLACE FUNCTION app_messenger_remap(p_author_id bigint, p_user_id bigint)
RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  g bigint;
BEGIN
  SELECT i.group_id INTO g
    FROM messenger_import_authors a JOIN messenger_imports i ON i.id = a.import_id
   WHERE a.id = p_author_id AND i.status = 'done';
  IF g IS NULL THEN
    RAISE EXCEPTION 'app_messenger_remap: no such name' USING ERRCODE = 'P0002';
  END IF;
  PERFORM app_assert_group_admin(g);
  IF p_user_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM memberships m
        WHERE m.group_id = g AND m.user_id = p_user_id AND m.status = 'active') THEN
    RAISE EXCEPTION 'app_messenger_remap: not a member' USING ERRCODE = '22023';
  END IF;
  PERFORM app_messenger_reassign(p_author_id, p_user_id);
END
$$;--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app_messenger_remap(bigint, bigint) FROM PUBLIC;--> statement-breakpoint

-- What the holder of a claim link may see, signed in or not: the group's name,
-- the name they are invited as and how many messages it wrote. Nothing for a
-- claimed link — it is single-use — or for an import that is not live.
CREATE OR REPLACE FUNCTION app_messenger_claim_info(p_token_hash text)
RETURNS TABLE (group_id bigint, group_name text, author_name text, message_count bigint)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT g.id, g.name, a.name,
         (SELECT count(*) FROM messages m
           WHERE m.import_id = a.import_id AND m.imported_author_name = a.name
             AND m.deleted_at IS NULL)
    FROM messenger_import_authors a
    JOIN messenger_imports i ON i.id = a.import_id AND i.status = 'done'
    JOIN groups g ON g.id = i.group_id AND g.deleted_at IS NULL
   WHERE a.claim_token_hash = p_token_hash
     AND a.claimed_at IS NULL
$$;--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app_messenger_claim_info(text) FROM PUBLIC;--> statement-breakpoint

-- Claim: the signed-in viewer becomes the name. They join the group (the link
-- is the admin's invitation — no approval step), unless they are banned or
-- expelled there: the refusal a group's invite link makes (invite-links.ts), or
-- a forwarded link would undo an expulsion.
-- Single-use: the second redemption finds nothing.
CREATE OR REPLACE FUNCTION app_messenger_claim(p_token_hash text)
RETURNS bigint
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  me bigint := app_current_user_id();
  a_id bigint;
  g bigint;
  st membership_status;
BEGIN
  IF me IS NULL THEN
    RAISE EXCEPTION 'app_messenger_claim: not signed in' USING ERRCODE = '42501';
  END IF;
  SELECT a.id, i.group_id INTO a_id, g
    FROM messenger_import_authors a
    JOIN messenger_imports i ON i.id = a.import_id AND i.status = 'done'
    JOIN groups gr ON gr.id = i.group_id AND gr.deleted_at IS NULL
   WHERE a.claim_token_hash = p_token_hash AND a.claimed_at IS NULL
   FOR UPDATE OF a;
  IF a_id IS NULL THEN
    RAISE EXCEPTION 'app_messenger_claim: no such link' USING ERRCODE = 'P0002';
  END IF;

  SELECT m.status INTO st FROM memberships m WHERE m.group_id = g AND m.user_id = me;
  IF st IN ('banned', 'expelled') THEN
    RAISE EXCEPTION 'app_messenger_claim: banned or expelled' USING ERRCODE = '42501';
  ELSIF st IS NULL THEN
    INSERT INTO memberships (user_id, group_id, role, status, joined_at)
    VALUES (me, g, 'member', 'active', now());
  ELSIF st <> 'active' THEN
    UPDATE memberships SET status = 'active', joined_at = now()
     WHERE group_id = g AND user_id = me;
  END IF;

  PERFORM app_messenger_reassign(a_id, me);
  UPDATE messenger_import_authors SET claimed_at = now() WHERE id = a_id;
  RETURN g;
END
$$;--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app_messenger_claim(text) FROM PUBLIC;--> statement-breakpoint

-- Undo: exactly the imported messages go (attachments and reactions cascade;
-- the files become unreferenced and the nightly reaper takes them). Messages
-- written in the chat afterwards stay. `message_count` is NOT rewound — it is
-- the counter `seq` is drawn from, and a later message must never reuse one.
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
$$;--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app_messenger_import_undo(bigint) FROM PUBLIC;--> statement-breakpoint

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'theta_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION app_create_group_chat(bigint) TO theta_app';
    EXECUTE 'GRANT EXECUTE ON FUNCTION app_messenger_remap(bigint, bigint) TO theta_app';
    EXECUTE 'GRANT EXECUTE ON FUNCTION app_messenger_claim_info(text) TO theta_app';
    EXECUTE 'GRANT EXECUTE ON FUNCTION app_messenger_claim(text) TO theta_app';
    EXECUTE 'GRANT EXECUTE ON FUNCTION app_messenger_import_undo(bigint) TO theta_app';
  END IF;
END $$;
