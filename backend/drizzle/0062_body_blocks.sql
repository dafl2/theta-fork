-- ===========================================================================
-- BODIES AS STRUCTURED BLOCKS — OSO-777
-- ===========================================================================
--
-- `body_blocks` is the same parse as `body_html`, as data: emitted from the
-- markdown-it token stream in the one write-time pass that renders the HTML
-- (src/lib/markdown.ts `renderBody`, src/lib/body-blocks.ts), so a client can
-- render a body without a parser and without a sanitizer.
--
-- NULLABLE, AND NOT BACKFILLED HERE. Rendering needs markdown-it, which SQL
-- does not have. `tools/body-blocks/backfill.ts`, run once the rollout has
-- FINISHED, fills existing rows; until then the API serves `bodyBlocks: null`
-- and a client falls back to `excerpt`. The old build keeps working through a
-- rolling deploy: it neither reads nor writes the column — so an edit it makes
-- in that window leaves the pre-edit blocks behind, and the backfill's default
-- full pass (it rewrites every row whose blocks differ) is what repairs it.
--
-- IF NOT EXISTS, as 0058: a development database may have it from a manual run.

ALTER TABLE "posts" ADD COLUMN IF NOT EXISTS "body_blocks" jsonb;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN IF NOT EXISTS "body_blocks" jsonb;--> statement-breakpoint

-- THE AUTHOR-DELETE SCRUB ERASES THE BLOCKS TOO (OSO-696). The blocks are the
-- author's words a second time; a scrub that left them would be the delete
-- that is not one. Both functions are 0053's verbatim plus one SET
-- line each — `[]` beside `body_html = ''`, the same "there is no text".
-- CREATE OR REPLACE keeps the grants 0053 made.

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
         body_blocks = '[]'::jsonb,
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
         body_html = '',
         body_blocks = '[]'::jsonb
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
$$;
