-- ===========================================================================
-- THE REACTIONS WHOSE EMOJI HAS NO IMAGE — OSO-479
-- ===========================================================================
--
-- Three columns hold a SNAPSHOT of a custom emoji's image, taken at reaction
-- time so display never re-resolves shortcode -> group -> upload:
-- `reactions.custom_emoji_url`, `message_reactions.custom_emoji_url` and
-- `user_emoji_frequencies.custom_emoji_url`. What is written into them today
-- is `mediaUrl(upload_id)` — `/theta/media/<id>`, a canonical internal
-- encoding of the ROW, which `modules/media/relocate.ts` parses back and
-- rebuilds on the `/api/v1` builder before it reaches a wire.
--
-- Rows written before the cutover hold something else: the raw object-store
-- path the old system kept in `uploads.url`.
--
--   /uploads/default/original/1X/<sha1>.png                    on stage
--   //theta-seaweedfs-filer:8333/theta/original/1X/<sha1>.png  in production (quirk M2)
--
-- `relocateMediaUrl` publishes NULL for those deliberately: the path says
-- WHERE THE BYTES LIVE, with no tier, no signature and no row to authorize
-- against, which is cutover blocker F-1's exact forbidden shape — and unlike
-- the `/theta/media` prefix it would be on the v1 wire permanently rather than
-- for one release. The cost is that the reaction renders with no image at all;
-- the emoji, its count and the reactor list are unaffected. This is the repair
-- that file's header asks for: rewrite the column to the one form it CAN
-- relocate.
--
-- THE AFFECTED SET, counted 2026-08-27: `reactions` 2, `message_reactions` 4,
-- `user_emoji_frequencies` 4 in production, and nothing at all on stage.
--
-- THE PREDICATE IS `isStoragePath()`, not a `/uploads/` prefix. Production's
-- value has no such prefix — it is an absolute SeaweedFS URL, the half
-- `keyForUrl()` already answers NULL for. What both deployments share is the
-- `original|optimized/<n>X/` segment of the tree layout
-- (`modules/uploads/store.ts#originalKey`), so that is what is matched.
--
-- A ROW WHOSE SHA1 MATCHES NO UPLOAD IS LEFT EXACTLY AS IT IS. The stored
-- string is the only surviving record of what that reaction pointed at, and
-- the row already renders as no image — blanking it would destroy the evidence
-- and improve nothing. `min(u.id)` is NULL for such a row and the join drops
-- it, which is also what happens to a path this cannot read a sha1 out of.
--
-- WHEN ONE SHA1 MATCHES SEVERAL UPLOADS, THE LOWEST ID WINS. `uploads_sha1_idx`
-- is a lookup index and not a unique one on purpose — two members uploading
-- the same file are two rows with two owners (db/schema/uploads.ts) — so a
-- duplicate is ordinary rather than a fault, and every candidate names the
-- same bytes, because the sha1 IS the content. Preferring an upload some
-- `custom_emojis` row still points at was considered and rejected: the emoji
-- may well have been deleted, which is the whole reason this column is a
-- snapshot, so that rule would decide different rows by different means for no
-- difference in what is served. `min(id)` is the oldest candidate and it is
-- deterministic — a second run cannot pick a different row or alternate
-- between two.
--
-- NO VARIANT SUFFIX. `data/reactions.ts#customEmojiMap` mints `mediaUrl(id)`
-- at the default variant and nothing writes another, so a backfilled value is
-- byte-identical to what a reaction made today stores. An `optimized/` path is
-- rewritten to the same plain form: it named a rendition of one upload, and
-- which rendition to serve is chosen at read time now.
--
-- IDEMPOTENT. A rewritten value is `/theta/media/<id>`, which is not a storage
-- path, so a second run selects nothing. Both conditions are stated anyway —
-- one excludes what is already canonical, one selects what is a storage path —
-- because they answer different questions and a reader should not have to
-- derive the first from the second.

UPDATE reactions r
   SET custom_emoji_url = '/theta/media/' || m.upload_id
  FROM (
        SELECT s.id,
               (SELECT min(u.id) FROM uploads u WHERE u.sha1 = s.sha1) AS upload_id
          FROM (
                SELECT id,
                       -- The last 40-hex run in the final path segment: the
                       -- filename is `<sha1>.<ext>` for an original and
                       -- `<sha1>_<size>.<ext>` for a rendition, and older
                       -- trees shard it under `2X/a/b/`.
                       substring(custom_emoji_url from '([0-9a-f]{40})[^/]*$') AS sha1
                  FROM reactions
                 WHERE custom_emoji_url IS NOT NULL
                   AND custom_emoji_url !~ '^/theta/media/[0-9]+'
                   AND custom_emoji_url ~ '(^|/)(original|optimized)/[0-9]+X/'
               ) s
         WHERE s.sha1 IS NOT NULL
       ) m
 WHERE r.id = m.id
   AND m.upload_id IS NOT NULL;
--> statement-breakpoint

-- The DM side. Same column, same snapshot, written by
-- `data/dms.ts#setMessageReaction`.
UPDATE message_reactions mr
   SET custom_emoji_url = '/theta/media/' || m.upload_id
  FROM (
        SELECT s.id,
               (SELECT min(u.id) FROM uploads u WHERE u.sha1 = s.sha1) AS upload_id
          FROM (
                SELECT id,
                       substring(custom_emoji_url from '([0-9a-f]{40})[^/]*$') AS sha1
                  FROM message_reactions
                 WHERE custom_emoji_url IS NOT NULL
                   AND custom_emoji_url !~ '^/theta/media/[0-9]+'
                   AND custom_emoji_url ~ '(^|/)(original|optimized)/[0-9]+X/'
               ) s
         WHERE s.sha1 IS NOT NULL
       ) m
 WHERE mr.id = m.id
   AND m.upload_id IS NOT NULL;
--> statement-breakpoint

-- The emoji picker's "most used" row. BOTH reaction paths write it — post
-- reactions and DM reactions — so it carries the same two pre-cutover shapes,
-- and an unrepaired row here is a blank tile in the picker rather than on a
-- post.
UPDATE user_emoji_frequencies f
   SET custom_emoji_url = '/theta/media/' || m.upload_id
  FROM (
        SELECT s.id,
               (SELECT min(u.id) FROM uploads u WHERE u.sha1 = s.sha1) AS upload_id
          FROM (
                SELECT id,
                       substring(custom_emoji_url from '([0-9a-f]{40})[^/]*$') AS sha1
                  FROM user_emoji_frequencies
                 WHERE custom_emoji_url IS NOT NULL
                   AND custom_emoji_url !~ '^/theta/media/[0-9]+'
                   AND custom_emoji_url ~ '(^|/)(original|optimized)/[0-9]+X/'
               ) s
         WHERE s.sha1 IS NOT NULL
       ) m
 WHERE f.id = m.id
   AND m.upload_id IS NOT NULL;
