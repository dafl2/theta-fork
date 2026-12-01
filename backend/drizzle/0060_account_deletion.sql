-- ===========================================================================
-- SLET KONTO — OSO-692, and the file half of OSO-701
-- ===========================================================================
--
-- 1. `uploads.reap_after` — WHEN THE NIGHTLY REAPER MAY TAKE AN UNREFERENCED
--    FILE. The reaper (`runPurgeExpiredDataJob`) stamps `now() + 30 days` on
--    an upload the first night it finds nothing pointing at it, clears the
--    stamp if something points at it again, and deletes the row and its bytes
--    once the stamp has passed and it is still unreferenced. An account
--    deletion stamps its owner's uploads `now()` instead, so they go on the
--    next run. NULL is "not known to be orphaned", which is every row today:
--    no backfill, the first run finds them.
ALTER TABLE uploads ADD COLUMN reap_after timestamptz;--> statement-breakpoint

CREATE INDEX uploads_reap_after_idx ON uploads (reap_after)
  WHERE reap_after IS NOT NULL;--> statement-breakpoint

COMMENT ON COLUMN uploads.reap_after IS
  'When the nightly reaper may delete this upload and its bytes if nothing '
  'references it. Stamped +30 days when first seen unreferenced, now() by an '
  'account deletion, cleared when referenced again; ''infinity'' = never '
  '(a custom emoji''s image). OSO-701/OSO-692.';--> statement-breakpoint

-- 1b. A CUSTOM EMOJI'S IMAGE IS NEVER REAPED. Deleting an emoji hard-deletes
--     its `custom_emojis` row (data/reactions.ts), but its image stays in use
--     through TEXT no foreign key can see: `custom_emoji_url` on reactions,
--     message reactions and emoji frequencies, and the
--     `<img class="theta-emoji" src="/theta/media/<id>">` that markdown writes
--     into a body. So an emoji's upload is stamped `infinity` — by trigger
--     the moment it becomes an emoji, and by the backfill below for every one
--     that is or ever was. The reaper stamps only NULL rows, never clears
--     `infinity`, and an account deletion does not overwrite it.
CREATE OR REPLACE FUNCTION custom_emojis_keep_upload() RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  UPDATE uploads SET reap_after = 'infinity' WHERE id = NEW.upload_id;
  RETURN NEW;
END
$$;--> statement-breakpoint

CREATE TRIGGER custom_emojis_keep_upload
  AFTER INSERT OR UPDATE OF upload_id ON custom_emojis
  FOR EACH ROW EXECUTE FUNCTION custom_emojis_keep_upload();--> statement-breakpoint

UPDATE uploads SET reap_after = 'infinity'
 WHERE scope_type = 'emoji'
    OR id IN (
      SELECT upload_id FROM custom_emojis
      UNION
      SELECT substring(custom_emoji_url FROM '^/theta/media/([0-9]+)')::bigint
        FROM reactions WHERE custom_emoji_url ~ '^/theta/media/[0-9]+'
      UNION
      SELECT substring(custom_emoji_url FROM '^/theta/media/([0-9]+)')::bigint
        FROM message_reactions WHERE custom_emoji_url ~ '^/theta/media/[0-9]+'
      UNION
      SELECT substring(custom_emoji_url FROM '^/theta/media/([0-9]+)')::bigint
        FROM user_emoji_frequencies WHERE custom_emoji_url ~ '^/theta/media/[0-9]+'
      UNION
      SELECT (regexp_matches(body_html, '/theta/media/([0-9]+)', 'g'))[1]::bigint
        FROM posts WHERE body_html LIKE '%/theta/media/%'
      UNION
      SELECT (regexp_matches(body_html, '/theta/media/([0-9]+)', 'g'))[1]::bigint
        FROM messages WHERE body_html LIKE '%/theta/media/%'
    );--> statement-breakpoint

-- 2. `app_delete_account` — THE WHOLE DELETION, IN THE CALLER'S TRANSACTION.
--
-- SECURITY DEFINER FOR THE REASON 0053 IS: the account's content is not all
-- visible to the account. A post in a group the member has since left, a
-- message in a conversation they left, a document in a group they were
-- removed from — RLS hides every one of them from `theta_app` with this
-- viewer, and an UPDATE the policy hides touches nothing and reports nothing.
-- A deletion that silently skipped the groups somebody had left would keep
-- exactly the content they are most likely to want gone.
--
-- The guard is that it only ever deletes THE VIEWER: `p_user_id` must be
-- `app.user_id`. The route decides everything else (the password, the
-- last-admin refusals) before calling it.
--
-- WHAT IT DOES, in order:
--
--   events        the account's own, DELETED, with their discussion (posts in
--                 the event's container), RSVPs, groups and mentions — the
--                 last three by cascade
--   documents     the account's uploads to group document libraries, DELETED
--   posts         every post and comment: deleted as if by its author and
--                 scrubbed by `app_scrub_author_deleted_post` (0053), so each
--                 becomes the "slettet" placeholder and replies under it
--                 survive. A MODERATOR's earlier removal is rewritten to the
--                 author's, because the scrub only acts on those — and the
--                 moderator's record names an account that is about to stop
--                 existing anyway. Reply counts of the threads they were in
--                 are recomputed, as `refreshThreadCounters` does.
--   flag copies   what reports copied of those posts (0054) — the words again
--   messages      every DM, deleted and scrubbed by `app_scrub_deleted_message`,
--                 and the excerpt in every DM notification they sent — the
--                 scrub finds a pre-`message_id` notification only by its
--                 quoted text, which has no SQL spelling
--   broadcasts    the mass-post's own copy of its text
--   uploads       stamped for the reaper's next run
--   users         the row. Everything else is a foreign key: sessions,
--                 profile (with the MitID hashes), memberships, reactions,
--                 votes, RSVPs, bookmarks, notifications, DM seats and reports
--                 cascade; authorship columns are set NULL.
CREATE OR REPLACE FUNCTION app_delete_account(p_user_id bigint)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_root bigint;
BEGIN
  IF p_user_id IS NULL OR p_user_id IS DISTINCT FROM app_current_user_id() THEN
    RAISE EXCEPTION 'app_delete_account: an account may only delete itself';
  END IF;

  DELETE FROM posts
   WHERE container_type = 'event'
     AND container_id IN (SELECT id FROM events WHERE author_id = p_user_id);
  DELETE FROM events WHERE author_id = p_user_id;
  DELETE FROM documents WHERE uploaded_by_id = p_user_id;

  UPDATE posts
     SET deleted_at = coalesce(deleted_at, now()),
         deleted_by_id = author_id
   WHERE author_id = p_user_id;
  UPDATE moderation_flags
     SET snapshot_title = NULL,
         snapshot_body_html = NULL
   WHERE post_id IN (SELECT id FROM posts WHERE author_id = p_user_id);
  PERFORM app_scrub_author_deleted_post(id) FROM posts WHERE author_id = p_user_id;

  FOR v_root IN
    WITH RECURSIVE up AS (
      SELECT parent_id AS id FROM posts
       WHERE author_id = p_user_id AND parent_id IS NOT NULL
      UNION
      SELECT p.parent_id FROM posts p JOIN up ON p.id = up.id
       WHERE p.parent_id IS NOT NULL
    )
    SELECT up.id FROM up JOIN posts r ON r.id = up.id WHERE r.parent_id IS NULL
  LOOP
    UPDATE posts
       SET reply_count = (
         WITH RECURSIVE thread AS (
           SELECT c.id FROM posts c
            WHERE c.parent_id = v_root AND c.deleted_at IS NULL
              AND c.published_at IS NOT NULL
           UNION ALL
           SELECT c.id FROM posts c JOIN thread t ON c.parent_id = t.id
            WHERE c.deleted_at IS NULL AND c.published_at IS NOT NULL
         )
         SELECT count(*)::int FROM thread)
     WHERE id = v_root;
  END LOOP;

  UPDATE messages
     SET deleted_at = now()
   WHERE author_id = p_user_id
     AND kind = 'regular'
     AND deleted_at IS NULL;
  PERFORM app_scrub_deleted_message(id, NULL)
     FROM messages
    WHERE author_id = p_user_id AND kind = 'regular';
  UPDATE notifications
     SET data = data - 'excerpt'
   WHERE actor_id = p_user_id
     AND notification_type = 1016 -- theta_direct_message
     AND data ? 'excerpt';

  UPDATE broadcasts SET title = NULL, body_raw = '' WHERE author_id = p_user_id;

  UPDATE uploads SET reap_after = now()
   WHERE user_id = p_user_id AND reap_after IS DISTINCT FROM 'infinity';

  DELETE FROM users WHERE id = p_user_id;
END
$$;--> statement-breakpoint

COMMENT ON FUNCTION app_delete_account(bigint) IS
  'Delete the calling account (p_user_id must be app.user_id): its events and '
  'documents, every post and message scrubbed to a placeholder, its uploads '
  'stamped for the reaper, then the users row. SECURITY DEFINER because the '
  'account''s content is not all visible to it. OSO-692.';--> statement-breakpoint

REVOKE ALL ON FUNCTION app_delete_account(bigint) FROM PUBLIC;--> statement-breakpoint

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'theta_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION app_delete_account(bigint) TO theta_app';
  END IF;
END $$;
