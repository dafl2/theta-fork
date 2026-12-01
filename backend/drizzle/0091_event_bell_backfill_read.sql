-- ===========================================================================
-- EVENT NOTIFICATIONS JOIN THE BELL — OSO-991
-- ===========================================================================
--
-- `eventReminder` (1008), `eventUpdated` (1009), `eventCancelled` (1010),
-- `eventRsvp` (1011) and `eventFull` (1012) used to be push/mail only, so
-- nothing ever showed them and nothing ever marked them read. Listed in the bell
-- now, every such row from before this release would arrive as unread at once
-- — a badge jump of a dozen stale "starter om 1 time" for an event long over.
-- They are marked read: still listed, not counted.
--
-- ONLY ROWS OLDER THAN A DAY, AND NOT ONE WHOSE MAIL IS STILL QUEUED. The last
-- day is news a member may not have seen yet — a cancellation ten minutes old
-- must still count. And the e-mail job mails only what is still unread, so a
-- row with a `pending_notification_emails` entry is left for the job, however
-- old (a drained or crash-looping worker).
--
-- EXPAND-SAFE. A data-only update of a flag every build reads the same way.

UPDATE notifications n SET read = true
WHERE n.read = false
  AND n.notification_type IN (1008, 1009, 1010, 1011, 1012)
  AND n.created_at < now() - interval '1 day'
  AND NOT EXISTS (SELECT 1 FROM pending_notification_emails p WHERE p.notification_id = n.id);
