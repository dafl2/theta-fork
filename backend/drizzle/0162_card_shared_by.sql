-- ===========================================================================
-- WHO SHARED A CARD BY HAND (OSO-1634)
-- ===========================================================================
--
-- "Del i gruppechatten" (drizzle/0161) can put an old post in the chat. Its
-- card said "Nyt opslag i gruppen" and pushed as if the author had just
-- written it. Now the card keeps who shared it, and says and pushes that.
--
-- `shared_by_id` is NULL on a card the group's switch wrote, and on one the
-- post's anonymous author shared themselves: naming the sharer would name
-- the author. The function decides that, so no caller can get it wrong. It
-- leans on `posts.is_anonymous` never changing after the post is made.
--
-- The 3-argument function of 0161 takes the sharer instead of a flag (a
-- sharer is what "by hand" means). It never served production, so it is
-- dropped rather than kept beside the new one; the 2-argument wrapper the
-- serving build calls is pointed at the new one in the same transaction.

ALTER TABLE "messages" ADD COLUMN "shared_by_id" bigint;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_shared_by_id_users_id_fk" FOREIGN KEY ("shared_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "messages_shared_by_id_idx" ON "messages" USING btree ("shared_by_id") WHERE "messages"."shared_by_id" IS NOT NULL;--> statement-breakpoint

DROP FUNCTION IF EXISTS app_share_post_in_group_chat(bigint, boolean, boolean);--> statement-breakpoint
CREATE OR REPLACE FUNCTION app_share_post_in_group_chat(p_post_id bigint, p_bump boolean, p_shared_by bigint)
  RETURNS bigint
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
DECLARE
  v_chat bigint;
  v_named bigint;
  v_seq integer;
  v_id bigint;
BEGIN
  SELECT c.id,
         CASE WHEN p.is_anonymous AND p.author_id = p_shared_by THEN NULL ELSE p_shared_by END
    INTO v_chat, v_named
    FROM posts p
    JOIN groups g ON g.id = p.group_id
    JOIN conversations c ON c.group_id = g.id
   WHERE p.id = p_post_id
     AND p.parent_id IS NULL
     AND p.container_type = 'group'
     AND p.deleted_at IS NULL
     AND p.published_at IS NOT NULL
     AND g.deleted_at IS NULL
     AND CASE WHEN p_shared_by IS NOT NULL THEN p.hidden_at IS NULL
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

  INSERT INTO messages (conversation_id, seq, kind, post_id, shared_by_id, published_at)
  VALUES (v_chat, v_seq, 'system', p_post_id, v_named, now())
  RETURNING id INTO v_id;
  RETURN v_id;
END
$$;--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app_share_post_in_group_chat(bigint, boolean, bigint) FROM PUBLIC;--> statement-breakpoint

CREATE OR REPLACE FUNCTION app_share_post_in_group_chat(p_post_id bigint, p_bump boolean)
  RETURNS bigint
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
  SELECT app_share_post_in_group_chat(p_post_id, p_bump, NULL::bigint)
$$;--> statement-breakpoint

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'theta_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION app_share_post_in_group_chat(bigint, boolean, bigint) TO theta_app';
  END IF;
END $$;
--> statement-breakpoint

-- WHO A CARD SHARED BY HAND PUSHES. `app_post_card_push_audience` of 0156
-- leaves out the members the post's own notification covered when it was
-- new (the group's bell). A share by hand may be of a post weeks old, so it
-- pushes them too; the product owner's call. The 1-argument function the
-- serving build calls keeps its answer.
CREATE OR REPLACE FUNCTION app_post_card_push_audience(p_message_id bigint, p_by_hand boolean)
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
     AND (p_by_hand OR NOT app_wants_post_notification(cp.user_id, p.group_id, p.event_id IS NOT NULL))
$$;--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app_post_card_push_audience(bigint, boolean) FROM PUBLIC;--> statement-breakpoint

CREATE OR REPLACE FUNCTION app_post_card_push_audience(p_message_id bigint)
  RETURNS SETOF bigint
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
  SELECT app_post_card_push_audience(p_message_id, false)
$$;--> statement-breakpoint

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'theta_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION app_post_card_push_audience(bigint, boolean) TO theta_app';
  END IF;
END $$;
