-- ===========================================================================
-- REACTIONS GET THEIR OWN SWITCH, AND ITS EMAIL IS OFF
-- ===========================================================================
--
-- A reaction used to answer to `activity` — the same pair as a reply to your
-- post. The product call (2026-09-28) is that a reaction is not worth an email
-- unless the member asks for one, and a reply still is; one switch cannot say
-- both.
--
-- `email_reactions` is OFF for EVERY row, including members whose
-- `email_activity` is on: turning it off for everybody who exists today is the
-- point, not a side effect of the default. A member who wants the mails back
-- turns it on.
--
-- `push_reactions` inherits `push_activity`, so nobody's phone changes
-- behaviour: somebody who had switched activity pushes off must not start
-- getting reaction pushes because a column appeared.
--
-- Members with no preferences row get the column defaults through
-- `DEFAULT_PREFERENCES` (policy.ts), which say the same thing: push on,
-- email off.

ALTER TABLE "notification_preferences" ADD COLUMN "push_reactions" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "notification_preferences" ADD COLUMN "email_reactions" boolean DEFAULT false NOT NULL;--> statement-breakpoint
UPDATE "notification_preferences" SET "push_reactions" = "push_activity";--> statement-breakpoint

-- THE QUEUE, ONCE. A reaction already queued for an email would still be
-- mailed by the first send after this deploy — the release that says there
-- are no more — so it goes. So does every row older than two hours: the old
-- scheduler's pg-boss singleton could refuse a row a job of its own
-- (src/modules/notifications/service.ts), and such a row waits for the
-- member's next notification and rides it out as a days-old email. No row
-- the old scheduler still intends to send is that old: its jobs ran within
-- about an hour of the row.
DELETE FROM "pending_notification_emails" p
  USING "notifications" n
  WHERE n.id = p.notification_id AND n.notification_type = 1001;--> statement-breakpoint
DELETE FROM "pending_notification_emails" WHERE created_at < now() - interval '2 hours';
