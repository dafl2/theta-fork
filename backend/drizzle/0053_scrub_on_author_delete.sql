-- ===========================================================================
-- SLETTET ER SLETTET — OSO-696
-- ===========================================================================
--
-- The privacy policy says "når du sletter noget, er det væk". A delete was
-- `deleted_at` and nothing else: the words stayed in `body_raw` (and in
-- `posts_search_danish_idx`, which is built over it), every notification that
-- quoted them kept its excerpt, and the attachments stayed linked. Every read
-- filtered the row, so nobody SAW any of it — but it was all still there.
--
-- WHEN THE AUTHOR DELETES, the words go in the same transaction. The row stays
-- as the placeholder the thread is built around (a tombstone keeps its
-- replies nested, a message keeps its `seq`), and `deleted_at` means what it
-- always meant. A MODERATOR removing somebody else's post is not touched: that
-- is the record of what the moderators did, and the queue's "Slettet" tab
-- renders it.
--
-- TWO FUNCTIONS, BECAUSE THE NOTIFICATIONS ARE NOT THE AUTHOR'S. Every row in
-- `notifications` belongs to its RECIPIENT and is owner-only (0004), and the
-- deleting transaction belongs to the author — the same wall 0048 met from the
-- reactor's side. So the scrub is SECURITY DEFINER, and it is the one
-- definition of "scrubbed": the delete path calls it and the backfill below
-- calls it. What makes that safe is the guard each one opens with. It acts
-- only on a row that is ALREADY deleted — by its own author, for a post — so
-- the worst a caller can do with it is erase a copy of words their author has
-- already withdrawn from everybody.
--
-- WHAT IS SCRUBBED, per post:
--
--   body_raw, body_html          -> ''   (NOT NULL; '' is what a tombstone renders)
--   title, dismissed_link_preview_url -> NULL
--   post_attachments, post_mentions   -> deleted
--   polls                        -> deleted, and poll_options / poll_votes with
--                                   them by cascade. The options are the
--                                   author's words; the votes are answers to a
--                                   question that no longer exists, and would
--                                   say how named people answered it.
--   notifications.data.excerpt      where post_id is the post
--   notifications.data.topic_title  where root_post_id is the post — a
--                                   comment's notification carries its ROOT's
--                                   title, so this is where a deleted root's
--                                   heading was copied to.
--
-- WHAT IS NOT: reactions, bookmarks and read marks (other people's acts, not
-- the author's words); moderation flags (the reporter's text); `is_anonymous`,
-- which the notification read path resolves identity from — clearing it would
-- NAME the author of a deleted anonymous post. The upload itself: unlinking
-- leaves it visible to its uploader alone (src/data/media.ts), an upload may
-- be shared by sha1, and reaping files is OSO-692's job, not a delete's.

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
         title = NULL,
         dismissed_link_preview_url = NULL
   WHERE id = p_post_id
     AND deleted_at IS NOT NULL
     AND deleted_by_id = author_id;
  IF NOT FOUND THEN
    RETURN;
  END IF;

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
$$;--> statement-breakpoint

COMMENT ON FUNCTION app_scrub_author_deleted_post(bigint) IS
  'Erase the words of a post its own author deleted: body, title, attachments, '
  'mentions, polls and the excerpts/titles notifications copied from it. A '
  'no-op unless deleted_at is set AND deleted_by_id = author_id. SECURITY '
  'DEFINER because the notifications belong to their recipients. OSO-696.';--> statement-breakpoint

REVOKE ALL ON FUNCTION app_scrub_author_deleted_post(bigint) FROM PUBLIC;--> statement-breakpoint

-- The DM half. `messages` carries no `deleted_by_id` — `DELETE /messages/{id}`
-- admits the author and nobody else — so being deleted is the whole guard.
--
-- A DM NOTIFICATION NAMES ITS CONVERSATION, NOT ITS MESSAGE. From this change
-- on the producer writes `message_id` too, and that is the match. A row
-- written before it has only `conversation_id`, so it is matched by what it
-- QUOTES: `p_excerpt` is the excerpt the producer would have written for this
-- message, computed by the caller with the producer's own function (there is
-- no SQL spelling of it). Same author, same conversation, same words. A second
-- message with identical words loses its excerpt too; that is a copy of the
-- same text, and the bell row falls back to having none.
--
-- AN EDITED MESSAGE QUOTES NOTHING ANY MORE. An edit (OSO-607) rewrites
-- body_raw and not the recipient's notification, so `p_excerpt` — computed
-- from the current body — misses the row that quotes the words the author
-- first edited away. Such a message takes every unnamed excerpt from its author
-- in its conversation with it: over-scrubbing costs an old bell row its
-- preview, under-scrubbing keeps text its author deleted twice.
CREATE OR REPLACE FUNCTION app_scrub_deleted_message(p_message_id bigint, p_excerpt text)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_conversation_id bigint;
  v_author_id bigint;
  v_edited boolean;
BEGIN
  UPDATE messages
     SET body_raw = '',
         body_html = ''
   WHERE id = p_message_id
     AND deleted_at IS NOT NULL
     AND kind = 'regular'
  RETURNING conversation_id, author_id, edited_at IS NOT NULL
       INTO v_conversation_id, v_author_id, v_edited;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  DELETE FROM message_attachments WHERE message_id = p_message_id;

  UPDATE notifications
     SET data = data - 'excerpt'
   WHERE notification_type = 1016 -- theta_direct_message
     AND actor_id = v_author_id
     AND data->>'conversation_id' = v_conversation_id::text
     AND data ? 'excerpt'
     AND (data->>'message_id' = p_message_id::text
          OR (NOT data ? 'message_id'
              AND (v_edited
                   OR (coalesce(p_excerpt, '') <> ''
                       AND data->>'excerpt' = p_excerpt))));
END
$$;--> statement-breakpoint

COMMENT ON FUNCTION app_scrub_deleted_message(bigint, text) IS
  'Erase the words of a deleted message: body, attachments and the excerpt in '
  'its recipients'' notifications (by message_id, or by the quoted excerpt for '
  'rows written before message_id was). A no-op unless deleted_at is set. '
  'SECURITY DEFINER because the notifications belong to their recipients. OSO-696.';--> statement-breakpoint

REVOKE ALL ON FUNCTION app_scrub_deleted_message(bigint, text) FROM PUBLIC;--> statement-breakpoint

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'theta_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION app_scrub_author_deleted_post(bigint) TO theta_app';
    EXECUTE 'GRANT EXECUTE ON FUNCTION app_scrub_deleted_message(bigint, text) TO theta_app';
  END IF;
END $$;--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- THE BACKFILL — only what can be told apart as the author's own delete.
-- ---------------------------------------------------------------------------
--
-- POSTS: `deleted_by_id = author_id`. Theta has written the actor there on
-- every delete since the port, and the ETL copied Discourse's `deleted_by_id`,
-- which was the actor there too. A NULL deleter is NOT guessed at: it is a
-- topic deleted from above, a Discourse grace-period stub (whose body Discourse
-- had already replaced with its own placeholder), or a deleter whose account
-- was erased since — the author, or a moderator, and nothing on the row says
-- which. Measured on stage: 120 deleted posts, 79 by their author, 39 with no
-- deleter, 2 by somebody else.
SELECT app_scrub_author_deleted_post(id)
  FROM posts
 WHERE deleted_at IS NOT NULL
   AND deleted_by_id = author_id;--> statement-breakpoint

-- MESSAGES: exactly two things have ever written `messages.deleted_at` — the
-- Discourse ETL, copying Discourse's own timestamps (all before the cutover on
-- 2026-08-24, when Discourse was switched off and the ETL deleted), and
-- `softDeleteMessage`, which arrived with OSO-564 on 2026-08-30 behind a route
-- that admits the author alone. So a deletion from that day on is the
-- author's, and one before it is an import whose deleter is unknown. No
-- `p_excerpt`: the excerpt has no SQL spelling, and no notification written
-- before this migration names its message, so the recipients' copies of these
-- are the one thing the backfill cannot reach.
SELECT app_scrub_deleted_message(id, NULL)
  FROM messages
 WHERE deleted_at >= '2026-08-30T00:00:00Z'
   AND kind = 'regular';
