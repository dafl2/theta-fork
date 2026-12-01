-- ===========================================================================
-- THE VIDEOS THAT ARE ALREADY POSTED AND ALREADY INVISIBLE — OSO-437
-- ===========================================================================
--
-- Until the commit this migration ships with, the structured write path filed
-- an attachment as `kind = 'image'` whenever the request did not say otherwise
-- (`resolveStructured`: `a.kind ?? "image"`, over a column whose default is
-- also `image`) — and the composer has never said otherwise, because the tray
-- sends ids and nothing else. `videoAttachments()` filters `kind = 'video'`
-- and `imageAttachments()` filters `kind = 'image'`, so a video posted through
-- the composer was written as an image row, drawn by neither, and simply
-- absent from the post. Stage: 29 `image`, 4 `audio`, 0 `video`.
--
-- The fix is in the write path. This is the rows it cannot reach: posts people
-- have already made, whose video is sitting in `post_attachments` under the
-- wrong kind and will stay invisible until somebody edits the post. Nobody
-- edits a post to fix a file they cannot see.
--
-- NARROW ON PURPOSE — VIDEO ONLY, and only where the upload really is one.
-- The general rule is `attachmentKindFor` (src/lib/mime.ts) and it is NOT
-- restated here: a second copy of the extension -> type table in SQL is
-- exactly how the base62 alphabet came to be wrong in two places (quirk U1),
-- and the other misfilings it would correct are cosmetic — an audio file drawn
-- as a chip is still there to click, a PDF drawn as a gallery tile is ugly but
-- present. A video is the one kind that DISAPPEARS, so it is the one kind this
-- touches, with the four extensions from `VIDEO_EXTENSIONS` and the
-- `video/...` content types the transcoder writes.
--
-- The extension is the authority for the same reason it is in the TypeScript:
-- a transcoded `.mov` has `extension = 'mp4'` and `content_type = 'video/mp4'`
-- while `original_filename` is still `klip.mov`, so the columns are read and
-- the filename is not.

UPDATE post_attachments pa
   SET kind = 'video'
  FROM uploads u
 WHERE u.id = pa.upload_id
   AND pa.kind <> 'video'
   AND (
     lower(u.extension) IN ('mp4', 'mov', 'webm', 'm4v')
     OR (u.extension IS NULL AND u.content_type LIKE 'video/%')
   );
--> statement-breakpoint

-- The same sweep on the DM side. `resolveAttachments` there took the sender's
-- word instead of defaulting (`a.kind ?? inferKind(...)`), so this is expected
-- to match nothing — the composer's tray does have a `video` kind and sends it
-- for anything the browser typed `video/*`. It runs anyway because "the row
-- says video, the render says otherwise" is the same defect wherever it is
-- true, and a file the browser typed as nothing was filed as `file`.
UPDATE message_attachments ma
   SET kind = 'video'
  FROM uploads u
 WHERE u.id = ma.upload_id
   AND ma.kind <> 'video'
   AND (
     lower(u.extension) IN ('mp4', 'mov', 'webm', 'm4v')
     OR (u.extension IS NULL AND u.content_type LIKE 'video/%')
   );
