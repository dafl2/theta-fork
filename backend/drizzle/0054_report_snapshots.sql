-- ===========================================================================
-- A REPORT KEEPS A COPY OF WHAT IT REPORTED — OSO-699
-- ===========================================================================
--
-- 0053 made an author's own delete erase the words (OSO-696). Nothing in that
-- told a REPORTED post apart, so somebody reported for harassment could delete
-- the evidence before a moderator looked, and the queue then showed the report
-- around an empty body. DM reports never had the problem: `dm_reports`
-- freezes the reported messages into `messages_snapshot` at report time. This
-- gives a member's report on a post or comment the same thing.
--
-- WHAT THE COPY IS: `title` and `body_html`, copied off the post in the
-- statement that files the report (`moderationRepo.insertFlag`), so an edit
-- between report and verdict does not change what was reported. HTML and not
-- `body_raw`: the queue renders HTML, and re-rendering the raw would resolve
-- today's names for yesterday's mentions. NOT the author: `posts.author_id`
-- and `is_anonymous` survive the scrub and the flag cascades with the post
-- row, so a second copy of who wrote it would be one more place an anonymous
-- author could leak from and no new fact.
--
-- IT IS THE TEXT AND NOTHING ELSE. Attachments, polls and their votes live in
-- their own tables and are not copied here — a report about a picture keeps
-- the words around the picture, and the author's delete takes the picture with
-- it (0053). Copying media would mean keeping the upload alive against its
-- uploader's delete, which is a bigger decision than this one; the queue says
-- plainly that the copy is text so nobody reads an empty card as "there was
-- nothing there".
--
-- WHAT IS NOT COPIED: an AUTOMATIC flag's post. Nobody reported it — the
-- wordlist or approval mode held the author's own post — and a copy there
-- would keep the words of every held post its author withdrew.
--
-- WHEN IT IS SHOWN: when the content has stopped being the evidence — the
-- author deleted it, or edited it since (`Flag.reportedCopy`). While the post
-- still says what was reported, the post is what the queue renders.
--
-- WHO CAN READ IT: the same as the flag row, `app_can_see_group_content` —
-- the policy a moderator-removed post's body sits behind in `posts` too. The
-- only reader on the wire is the moderators' queue.
--
-- HOW LONG: `runPurgeExpiredDataJob` empties it 90 days after the report was
-- closed — or 90 days after it was FILED, for a report nothing ever closes —
-- and does the same to `dm_reports.messages_snapshot`. The report row stays
-- as the record of what was decided.

ALTER TABLE moderation_flags ADD COLUMN snapshot_title text;--> statement-breakpoint
ALTER TABLE moderation_flags ADD COLUMN snapshot_body_html text;--> statement-breakpoint

-- The reports already open when this ships get a copy of the post as it is
-- now, which is the best there is. One whose post its author deleted before
-- this ran has nothing left to copy: 0053's backfill scrubbed it.
UPDATE moderation_flags f
   SET snapshot_title = p.title,
       snapshot_body_html = p.body_html
  FROM posts p
 WHERE p.id = f.post_id
   AND f.status = 'pending'
   AND NOT f.is_automatic
   AND p.deleted_at IS NULL;
