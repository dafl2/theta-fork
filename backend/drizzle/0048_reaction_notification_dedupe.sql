-- ===========================================================================
-- ONE UNREAD REACTION NOTIFICATION PER (RECIPIENT, POST, REACTOR) — OSO-603
--
-- `notifyReaction` emits when `isNew` is true, and `isNew` is only false for an
-- emoji SWAP (the reactor already had a row in `reactions`). Remove a reaction
-- and set it again and `isNew` is true a second time, so the recipient got a
-- SECOND, identical bell row — and, because the digest bundles unread rows, a
-- second identical line in the email. That is what OSO-603 reported.
--
-- The producer now asks whether it has already said this, and the question is
-- the problem: `notifications` is owner-only for SELECT (drizzle/0004) and the
-- row belongs to the RECIPIENT while the transaction belongs to the REACTOR.
-- The NP4 docblock in src/modules/notifications/producers.ts named the two
-- ways past that — the admin connection in a request handler, or a
-- SECURITY DEFINER function — and declined both because no reader depended on
-- it. A reader now does. This is the second one, and it is the narrower:
-- test/chokepoint.test.ts exists to keep the BYPASSRLS connection out of the
-- request path.
--
-- It is a capability read in the same sense as 0002's:
--
--   * It answers a BOOLEAN. No row, no id, no payload, no emoji, no timestamp.
--   * It is keyed on all three of recipient, post and actor, and the caller
--     supplies its own id as the actor — so it cannot be used to enumerate
--     anybody's notifications, only to ask "did MY reaction to THIS post
--     already produce an unread row for its author".
--   * It is pinned to `notification_type = 1001` (theta_reaction) in the body,
--     so it cannot be pointed at mentions, moderation or DM notifications.
--
-- `read = false` and not "exists at all" on purpose: once the recipient has
-- SEEN that somebody reacted, a reaction made again later is news again. The
-- duplicate this closes is two unread rows saying the same thing at once.
--
-- No new index. The predicate is covered well enough by
-- `notifications_user_id_unread_idx` (user_id, created_at DESC) WHERE NOT read,
-- and the row count per user is small.
-- ===========================================================================

CREATE OR REPLACE FUNCTION app_unread_reaction_notification_exists(
  p_user_id  bigint,
  p_post_id  bigint,
  p_actor_id bigint
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
PARALLEL SAFE
SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM notifications n
    WHERE n.user_id = p_user_id
      AND n.post_id = p_post_id
      AND n.actor_id = p_actor_id
      AND n.notification_type = 1001
      AND n.read = false
  );
$$;--> statement-breakpoint

COMMENT ON FUNCTION app_unread_reaction_notification_exists(bigint, bigint, bigint) IS
  'Has this actor''s reaction to this post already produced an UNREAD bell row '
  'for this recipient? SECURITY DEFINER because notifications are owner-only '
  'for SELECT and the asking transaction belongs to the reactor, not the '
  'recipient. Returns a boolean and nothing else, and is pinned to '
  'notification_type 1001 (theta_reaction). OSO-603.';--> statement-breakpoint

REVOKE ALL ON FUNCTION app_unread_reaction_notification_exists(bigint, bigint, bigint) FROM PUBLIC;--> statement-breakpoint

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'theta_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION app_unread_reaction_notification_exists(bigint, bigint, bigint) TO theta_app';
  END IF;
END $$;--> statement-breakpoint
