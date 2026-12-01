-- ===========================================================================
-- POSTS AND EVENTS AS CARDS IN THE GROUP CHAT (OSO-1610 / OSO-1611)
-- theta-internal/plans/superpowers/specs/2026-11-25-post-cards-in-group-chat.md
-- ===========================================================================
--
-- Every new post or event in a group that has a chat appears in that chat as
-- a card: a `messages` row that holds the post's id and NOTHING ELSE. Its
-- text, author, reactions, comment count and removal are the post's, read
-- when the thread is.
--
--   A CARD IS `post_id IS NOT NULL`. There is no new `message_kind`: the row
--   is `kind = 'system'` with no `action_code`, no `author_id` and no text.
--   That is for the build that is serving while this migration runs, and for
--   a rollback: it has a closed `kind` on the wire and would answer 500 for
--   every thread holding a kind it does not know. A system line with no code
--   it already serves, counts as nothing and draws as "… opdaterede
--   samtalen". The build that knows cards serves the row as `post_card`.
--
--   NO AUTHOR ON THE ROW. The post may be anonymous, and the serving build
--   above puts a system line's `author_id` on the wire as its subject. Who
--   wrote the post is read off the post, by the readers that know its rule.
--
--   messages.post_id            the post. The post's hard delete takes the
--                               card with it.
--   groups.share_posts_in_chat  the admins' switch, on by default, also for a
--                               group that has its chat today. Off stops new
--                               cards; old ones stay.
--   conversation_participants.post_card_push
--                               the member's own switch for the card's push.
--
-- EXPAND-ONLY: new nullable/defaulted columns, a new CHECK no existing row
-- can fail, new functions and triggers. Nothing is dropped, renamed or
-- changed in shape.

ALTER TABLE messages
  ADD COLUMN IF NOT EXISTS post_id bigint
    CONSTRAINT messages_post_id_posts_id_fk REFERENCES posts(id) ON DELETE CASCADE;--> statement-breakpoint

ALTER TABLE messages DROP CONSTRAINT IF EXISTS messages_post_card_shape;--> statement-breakpoint
ALTER TABLE messages
  ADD CONSTRAINT messages_post_card_shape
  CHECK (post_id IS NULL OR (kind = 'system' AND action_code IS NULL AND author_id IS NULL));--> statement-breakpoint

-- ONE CARD PER POST PER CHAT, and "the cards of this chat".
CREATE UNIQUE INDEX IF NOT EXISTS messages_conversation_id_post_id_key
  ON messages (conversation_id, post_id) WHERE post_id IS NOT NULL;--> statement-breakpoint
-- A post's card: the triggers below, the read rule, the FK's cascade.
CREATE INDEX IF NOT EXISTS messages_post_id_idx
  ON messages (post_id) WHERE post_id IS NOT NULL;--> statement-breakpoint

ALTER TABLE groups
  ADD COLUMN IF NOT EXISTS share_posts_in_chat boolean NOT NULL DEFAULT true;--> statement-breakpoint

ALTER TABLE conversation_participants
  ADD COLUMN IF NOT EXISTS post_card_push boolean NOT NULL DEFAULT true;--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- Writing a card
-- ---------------------------------------------------------------------------
--
-- SECURITY DEFINER, because `messages_all` and `conversations_update` admit a
-- participant only and whoever publishes a post need not hold a seat: an
-- inherited parent admin, an event's co-editor, a connected app, a job. It
-- takes nothing from the caller but the post's id: the chat and the
-- conditions are all read off the post, so the most any caller can make
-- it do is write the one card that post was due anyway.
--
-- `message_count` is the seq source, drawn under the conversation's row lock
-- exactly as `insertMessage` (src/data/dms.ts) draws it; the lock is also what
-- makes "is there a card already" safe to ask first, so a second call spends
-- no seq. `p_bump` false leaves `last_message_at` alone: a post held for
-- review has a card nobody else can see yet, and it must not lift the chat.
--
-- Returns the card's id, or NULL when nothing was written.

CREATE OR REPLACE FUNCTION app_share_post_in_group_chat(p_post_id bigint, p_bump boolean)
  RETURNS bigint
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
DECLARE
  v_chat bigint;
  v_seq integer;
  v_id bigint;
BEGIN
  SELECT c.id INTO v_chat
    FROM posts p
    JOIN groups g ON g.id = p.group_id
    JOIN conversations c ON c.group_id = g.id
   WHERE p.id = p_post_id
     AND p.parent_id IS NULL
     AND p.container_type = 'group'
     AND p.deleted_at IS NULL
     AND p.published_at IS NOT NULL
     AND g.deleted_at IS NULL
     AND g.share_posts_in_chat
     FOR UPDATE OF c;
  IF v_chat IS NULL THEN
    RETURN NULL;
  END IF;
  IF EXISTS (SELECT 1 FROM messages m
              WHERE m.post_id = p_post_id AND m.conversation_id = v_chat) THEN
    RETURN NULL;
  END IF;

  UPDATE conversations
     SET message_count = message_count + 1,
         last_message_at = CASE WHEN p_bump THEN now() ELSE last_message_at END
   WHERE id = v_chat
  RETURNING message_count INTO v_seq;

  INSERT INTO messages (conversation_id, seq, kind, post_id, published_at)
  VALUES (v_chat, v_seq, 'system', p_post_id, now())
  RETURNING id INTO v_id;
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app_share_post_in_group_chat(bigint, boolean) FROM PUBLIC;--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- Who a card counts for
-- ---------------------------------------------------------------------------
--
-- A member who already gets the post's own notification for this group (the
-- bell in the group header, or "nye opslag" account-wide) is told by that, so
-- the card is silent for them: no unread, no push. THIS IS THAT QUESTION, ONCE,
-- for the unread counts (src/data/dms.ts) and the push audience below alike.
--
-- It is `shouldShowInApp || shouldSendPush` of
-- src/modules/notifications/policy.ts for `postCreated` (`eventCreated` when
-- `p_is_event`), in the same order: the group muted, then the per-group
-- answer for the type, then the group's push override, then (posts only: a
-- new event is opt-in per group, OSO-391) the account-wide switches, whose
-- defaults are off. test/api-v1-post-cards.test.ts holds the two together.
-- E-mail is not part of it: a mail an hour later is not what the card's
-- unread dot would repeat.
--
-- Plain SQL with no SET clause and not SECURITY DEFINER (both tables are
-- readable by every role, drizzle/0004), so the planner inlines it into the
-- unread counts, which ask it once per unread card.

CREATE OR REPLACE FUNCTION app_wants_post_notification(
  p_user_id bigint, p_group_id bigint, p_is_event boolean
) RETURNS boolean
  LANGUAGE sql STABLE
AS $$
  SELECT COALESCE(
    (SELECT CASE WHEN o.muted THEN false
                 ELSE COALESCE(
                        CASE WHEN p_is_event THEN o.events_override ELSE o.posts_override END,
                        o.push_override)
            END
       FROM group_notification_overrides o
      WHERE o.user_id = p_user_id AND o.group_id = p_group_id),
    CASE WHEN p_is_event THEN false
         ELSE COALESCE(
                (SELECT np.push_posts OR np.in_app_posts
                   FROM notification_preferences np
                  WHERE np.user_id = p_user_id),
                false)
    END)
$$;--> statement-breakpoint

-- WHO GETS THE CARD'S PUSH, by seat: everyone it counts for (not the post's
-- author, not a member the post's own notification covers), whose seat is not
-- muted, who kept "Notifikationer om nye opslag" on, and who passes the rules
-- a chat message's push does (`dmRecipients`: seated, not a bot, has not
-- blocked the author). The `messages` preference and quiet hours are the
-- notification service's, per recipient. A hidden or deleted post pushes
-- nobody.
--
-- A MEMBER WHO MUTED THE GROUP'S NOTIFICATIONS GETS NO PUSH. The card still
-- counts as unread for them (the bell does not cover them), but muting a
-- group must never produce more pushes than it did before cards.
--
-- AN ANONYMOUS POST IGNORES BLOCKS: leaving out exactly the members who
-- blocked its author would tell them who wrote it.
--
-- SECURITY DEFINER for the reason `app_share_post_in_group_chat` is: seats are
-- readable by participants only, and the publisher need not be one.

CREATE OR REPLACE FUNCTION app_post_card_push_audience(p_message_id bigint)
  RETURNS SETOF bigint
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
  SELECT cp.user_id
    FROM messages m
    JOIN posts p ON p.id = m.post_id
    JOIN conversation_participants cp ON cp.conversation_id = m.conversation_id
    JOIN users u ON u.id = cp.user_id
   WHERE m.id = p_message_id
     AND p.deleted_at IS NULL
     AND p.hidden_at IS NULL
     AND cp.state IN ('pending', 'accepted')
     AND NOT cp.muted
     AND cp.post_card_push
     AND NOT u.is_bot
     AND cp.user_id IS DISTINCT FROM p.author_id
     AND (p.is_anonymous OR NOT EXISTS (
            SELECT 1 FROM dm_blocks b
             WHERE b.user_id = cp.user_id AND b.blocked_user_id = p.author_id))
     AND NOT EXISTS (SELECT 1 FROM group_notification_overrides o
                      WHERE o.user_id = cp.user_id AND o.group_id = p.group_id AND o.muted)
     AND NOT app_wants_post_notification(cp.user_id, p.group_id, p.event_id IS NOT NULL)
$$;--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app_post_card_push_audience(bigint) FROM PUBLIC;--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- A hidden, shown again, deleted or edited post moves its card
-- ---------------------------------------------------------------------------
--
-- Nothing about the card is rewritten when its post changes: the thread and
-- the counts read the post. But the clients poll on fingerprints that read
-- `messages` and seats only (`inboxFingerprint`,
-- `conversationMessagesFingerprint`), so the card's `updated_at` moves, and
-- that is all. Hidden, shown again and deleted take the card out of (or back
-- into) the thread, the count and the inbox row; an edited body changes the
-- inbox row's line. A trigger and not a call in each path, because the paths
-- are many (a moderator's hide, the approval that un-hides, the author's
-- delete, the queue's, an event's cards rewritten or retired by
-- `app_sync_event_cards`, an account deleted) and the one forgotten leaves a
-- card on screen for a post that is gone. SECURITY DEFINER for the reason
-- above: the moderator need not sit in the chat.

CREATE OR REPLACE FUNCTION app_touch_post_cards() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
BEGIN
  UPDATE messages SET updated_at = now() WHERE post_id = NEW.id;
  RETURN NULL;
END
$$;--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app_touch_post_cards() FROM PUBLIC;--> statement-breakpoint

DROP TRIGGER IF EXISTS posts_touch_post_cards_trg ON posts;--> statement-breakpoint
CREATE TRIGGER posts_touch_post_cards_trg
  AFTER UPDATE OF hidden_at, deleted_at, body_raw ON posts
  FOR EACH ROW
  WHEN (NEW.parent_id IS NULL
        AND (OLD.hidden_at IS DISTINCT FROM NEW.hidden_at
             OR OLD.deleted_at IS DISTINCT FROM NEW.deleted_at
             OR OLD.body_raw IS DISTINCT FROM NEW.body_raw))
  EXECUTE FUNCTION app_touch_post_cards();--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- A card that goes away steps the read markers on it back
-- ---------------------------------------------------------------------------
--
-- A card is deleted only with its post (the cascade above: an account
-- deleted with its events, say). `conversation_participants.
-- last_read_message_id` is ON DELETE SET NULL, and NULL reads as "nothing
-- read": every seat parked on that card would wake up to the whole chat
-- unread. So before the row goes, those seats step back to the message
-- before it in the same chat.

CREATE OR REPLACE FUNCTION app_step_back_from_post_card() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
BEGIN
  UPDATE conversation_participants cp
     SET last_read_message_id = (
           SELECT m.id FROM messages m
            WHERE m.conversation_id = OLD.conversation_id AND m.seq < OLD.seq
            ORDER BY m.seq DESC LIMIT 1)
   WHERE cp.conversation_id = OLD.conversation_id
     AND cp.last_read_message_id = OLD.id;
  RETURN OLD;
END
$$;--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app_step_back_from_post_card() FROM PUBLIC;--> statement-breakpoint

DROP TRIGGER IF EXISTS messages_post_card_step_back_trg ON messages;--> statement-breakpoint
CREATE TRIGGER messages_post_card_step_back_trg
  BEFORE DELETE ON messages
  FOR EACH ROW
  WHEN (OLD.post_id IS NOT NULL)
  EXECUTE FUNCTION app_step_back_from_post_card();--> statement-breakpoint

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'theta_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION app_share_post_in_group_chat(bigint, boolean) TO theta_app';
    EXECUTE 'GRANT EXECUTE ON FUNCTION app_post_card_push_audience(bigint) TO theta_app';
  END IF;
END $$;
