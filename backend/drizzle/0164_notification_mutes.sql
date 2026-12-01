-- ===========================================================================
-- OSO-1640: A CONVERSATION MUTED FOR A WHILE, AND A POST MUTED
-- ===========================================================================
--
-- 1. `conversation_participants.muted_until`. "Slå lyd fra" now offers 1, 8
--    and 24 hours beside "until I turn it back on". NULL is the latter, and
--    is what every existing mute is. There is NO JOB: a mute is in force
--    while `muted AND (muted_until IS NULL OR muted_until > now())`, and every
--    reader asks exactly that, so an expired mute simply stops counting and
--    tells nobody. The installed apps keep sending `{muted: true}` alone,
--    which the route reads as indefinite.
--
--    No CHECK tying the two together: during the rolling deploy the previous
--    build writes `muted = false` and leaves `muted_until` as it was, which a
--    CHECK would refuse. A stale `muted_until` under `muted = false` means
--    nothing to any reader.
--
-- 2. `post_mutes`, `event_mutes` (drizzle/0121) for a post: one row per
--    person who switched a post's notifications off. Always a root post. Read
--    by the notification chokepoint inside whoever's transaction caused the
--    notification, so SELECT is open; only the person themselves writes.
--
-- 3. `app_post_card_push_audience(bigint, boolean)` (drizzle/0162) reads the
--    seat's mute, so it learns the expiry too. 0162's body, same signature
--    and RETURNS; only the mute predicate changes. The 1-argument function
--    calls this one, so it follows.
--
-- Expand-only: the previous build never reads either new object.

ALTER TABLE "conversation_participants" ADD COLUMN IF NOT EXISTS "muted_until" timestamp with time zone;--> statement-breakpoint

CREATE TABLE IF NOT EXISTS post_mutes (
  post_id bigint NOT NULL
    CONSTRAINT post_mutes_post_id_posts_id_fk REFERENCES posts(id) ON DELETE CASCADE,
  user_id bigint NOT NULL
    CONSTRAINT post_mutes_user_id_users_id_fk REFERENCES users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS post_mutes_post_id_user_id_key ON post_mutes (post_id, user_id);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS post_mutes_user_id_idx ON post_mutes (user_id);--> statement-breakpoint

ALTER TABLE post_mutes ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE post_mutes FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS post_mutes_select ON post_mutes;--> statement-breakpoint
CREATE POLICY post_mutes_select ON post_mutes FOR SELECT USING (true);--> statement-breakpoint
DROP POLICY IF EXISTS post_mutes_insert ON post_mutes;--> statement-breakpoint
CREATE POLICY post_mutes_insert ON post_mutes FOR INSERT
  WITH CHECK (user_id = app_current_user_id());--> statement-breakpoint
DROP POLICY IF EXISTS post_mutes_delete ON post_mutes;--> statement-breakpoint
CREATE POLICY post_mutes_delete ON post_mutes FOR DELETE
  USING (user_id = app_current_user_id());--> statement-breakpoint

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'theta_app') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON post_mutes TO theta_app';
  END IF;
END $$;--> statement-breakpoint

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
     AND NOT (cp.muted AND (cp.muted_until IS NULL OR cp.muted_until > now()))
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
REVOKE EXECUTE ON FUNCTION app_post_card_push_audience(bigint, boolean) FROM PUBLIC;
