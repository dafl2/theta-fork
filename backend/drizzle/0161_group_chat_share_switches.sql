-- ===========================================================================
-- THE GROUP CHAT'S OWN SWITCHES (OSO-1634)
-- ===========================================================================
--
-- 0156 put every new post and event in the group chat as a card, on by
-- default, behind one switch. Now:
--
--   OFF BY DEFAULT, AND OFF EVERYWHERE. The product owner's call: a chat that
--   fills with every post is not what most groups want, so the admins opt in.
--   Every group is switched off here, also the ones that had it on since 0156.
--   The cards already in a chat stay.
--
--   POSTS AND EVENTS ON THEIR OWN SWITCHES. `share_posts_in_chat` is new
--   posts only from here on; `share_events_in_chat` is new events.
--
--   BY HAND. Any member with a seat in the chat may share one post into it
--   from the post's ⋯ menu (`POST /posts/{id}/share-in-chat`), whatever the
--   switches say. `p_by_hand` is that: the same card, the same one-per-post
--   rule, without the switch. Who may is the route's question (a seat in the
--   chat), asked before it calls.
--
-- EXPAND-ONLY in shape: a new column, a new function. The 2-argument
-- function keeps its signature and return type for the build that is serving
-- while this runs; it now asks the switch that fits the post.

ALTER TABLE "groups" ALTER COLUMN "share_posts_in_chat" SET DEFAULT false;--> statement-breakpoint
ALTER TABLE "groups" ADD COLUMN IF NOT EXISTS "share_events_in_chat" boolean DEFAULT false NOT NULL;--> statement-breakpoint
UPDATE "groups" SET "share_posts_in_chat" = false WHERE "share_posts_in_chat";--> statement-breakpoint

-- `app_share_post_in_group_chat` of drizzle/0156, with the switch per kind
-- and the by-hand arm. A by-hand share also wants the post visible: a held
-- post's card is written silently by the publish path, never by a member.
CREATE OR REPLACE FUNCTION app_share_post_in_group_chat(p_post_id bigint, p_bump boolean, p_by_hand boolean)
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
     AND CASE WHEN p_by_hand THEN p.hidden_at IS NULL
              WHEN p.event_id IS NOT NULL THEN g.share_events_in_chat
              ELSE g.share_posts_in_chat END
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
REVOKE EXECUTE ON FUNCTION app_share_post_in_group_chat(bigint, boolean, boolean) FROM PUBLIC;--> statement-breakpoint

-- The serving build's call: the switches decide.
CREATE OR REPLACE FUNCTION app_share_post_in_group_chat(p_post_id bigint, p_bump boolean)
  RETURNS bigint
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
  SELECT app_share_post_in_group_chat(p_post_id, p_bump, false)
$$;--> statement-breakpoint

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'theta_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION app_share_post_in_group_chat(bigint, boolean, boolean) TO theta_app';
  END IF;
END $$;
