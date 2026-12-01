-- ===========================================================================
-- ROW-LEVEL SECURITY FOR THE NOTIFICATION TABLES
--
-- Migration 0001 enabled RLS on groups, posts, post_attachments, conversations
-- and messages — the tables the PR #107 leak went through. It did not cover
-- the six tables this domain owns, so today a repository function that forgot
-- its `user_id = viewer` predicate would return EVERY user's notifications,
-- their preferences, and the endpoints their browsers push to. Those rows are
-- the most personal in the database.
--
-- This closes that, keyed on the same `app.user_id` and reusing 0001's
-- `app_current_user_id()`. Hand-written and idempotent, for the same reason
-- 0001 is: drizzle-kit does not model policies and must never try to revert
-- them.
--
-- READ/UPDATE/DELETE ARE OWNER-ONLY. INSERT IS NOT, and that asymmetry is the
-- whole design: creating a notification FOR SOMEBODY ELSE is what the entire
-- system does — a reply notifies the author, a membership request notifies the
-- admins — and it happens inside the acting user's request transaction. A
-- WITH CHECK of `user_id = app_current_user_id()` would block every real
-- notification the platform sends. So the write side stays where it can
-- produce a sensible error (the service layer), and the read side, which is
-- where a leak would actually happen, is closed here.
--
-- Jobs connect as the owner (BYPASSRLS) and are unaffected; see
-- `withSystemData` in src/data/notifications.ts.
-- ===========================================================================

ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE notifications FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS notifications_select ON notifications;--> statement-breakpoint
CREATE POLICY notifications_select ON notifications FOR SELECT
  USING (user_id = app_current_user_id());--> statement-breakpoint
DROP POLICY IF EXISTS notifications_insert ON notifications;--> statement-breakpoint
CREATE POLICY notifications_insert ON notifications FOR INSERT
  WITH CHECK (app_current_user_id() IS NOT NULL);--> statement-breakpoint
DROP POLICY IF EXISTS notifications_update ON notifications;--> statement-breakpoint
CREATE POLICY notifications_update ON notifications FOR UPDATE
  USING (user_id = app_current_user_id())
  WITH CHECK (user_id = app_current_user_id());--> statement-breakpoint
DROP POLICY IF EXISTS notifications_delete ON notifications;--> statement-breakpoint
CREATE POLICY notifications_delete ON notifications FOR DELETE
  USING (user_id = app_current_user_id());--> statement-breakpoint

-- The two PREFERENCE tables are WRITE-restricted but READ-open, and the
-- asymmetry is forced by what a notification system does: deciding whether to
-- push or mail requires reading the RECIPIENT's preferences and their override
-- for the group, from the transaction of the person who caused the
-- notification. An own-rows-only SELECT policy makes that read come back empty
-- — and "empty" means "the defaults", so a member who had turned everything
-- off would start getting push notifications again. Silently.
--
-- What the write policies still buy is real: no request can create or alter
-- another user's settings, whatever a repository forgets. Reads are filtered by
-- `user_id = viewer` in src/data/notifications.ts, and the route tests assert
-- that one user cannot see or delete another's rows through the API.
ALTER TABLE notification_preferences ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE notification_preferences FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS notification_preferences_own ON notification_preferences;--> statement-breakpoint
DROP POLICY IF EXISTS notification_preferences_select ON notification_preferences;--> statement-breakpoint
CREATE POLICY notification_preferences_select ON notification_preferences FOR SELECT
  USING (true);--> statement-breakpoint
DROP POLICY IF EXISTS notification_preferences_insert ON notification_preferences;--> statement-breakpoint
CREATE POLICY notification_preferences_insert ON notification_preferences FOR INSERT
  WITH CHECK (user_id = app_current_user_id());--> statement-breakpoint
DROP POLICY IF EXISTS notification_preferences_update ON notification_preferences;--> statement-breakpoint
CREATE POLICY notification_preferences_update ON notification_preferences FOR UPDATE
  USING (user_id = app_current_user_id())
  WITH CHECK (user_id = app_current_user_id());--> statement-breakpoint
DROP POLICY IF EXISTS notification_preferences_delete ON notification_preferences;--> statement-breakpoint
CREATE POLICY notification_preferences_delete ON notification_preferences FOR DELETE
  USING (user_id = app_current_user_id());--> statement-breakpoint

ALTER TABLE group_notification_overrides ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE group_notification_overrides FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS group_notification_overrides_own ON group_notification_overrides;--> statement-breakpoint
DROP POLICY IF EXISTS group_notification_overrides_select ON group_notification_overrides;--> statement-breakpoint
CREATE POLICY group_notification_overrides_select ON group_notification_overrides FOR SELECT
  USING (true);--> statement-breakpoint
DROP POLICY IF EXISTS group_notification_overrides_insert ON group_notification_overrides;--> statement-breakpoint
CREATE POLICY group_notification_overrides_insert ON group_notification_overrides FOR INSERT
  WITH CHECK (user_id = app_current_user_id());--> statement-breakpoint
DROP POLICY IF EXISTS group_notification_overrides_update ON group_notification_overrides;--> statement-breakpoint
CREATE POLICY group_notification_overrides_update ON group_notification_overrides FOR UPDATE
  USING (user_id = app_current_user_id())
  WITH CHECK (user_id = app_current_user_id());--> statement-breakpoint
DROP POLICY IF EXISTS group_notification_overrides_delete ON group_notification_overrides;--> statement-breakpoint
CREATE POLICY group_notification_overrides_delete ON group_notification_overrides FOR DELETE
  USING (user_id = app_current_user_id());--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- push_subscriptions AND expo_push_subscriptions ARE DELIBERATELY LEFT WITHOUT
-- RLS. This is the one place where the backstop and the feature are actually
-- incompatible, so it is written down rather than discovered later.
--
-- A push endpoint (and an Expo token) identifies ONE BROWSER PROFILE or one app
-- install, and both columns are UNIQUE. When a second account signs in on that
-- device, the row MUST move to them — otherwise the device keeps waking up with
-- the previous account's notifications, which is a real leak between two people
-- sharing a laptop.
--
-- Claiming it means writing a row you are not allowed to READ, and PostgreSQL
-- applies SELECT policies to any statement that has to find rows first: an
-- `UPDATE … WHERE endpoint = $1` silently matches nothing, and an
-- `INSERT … ON CONFLICT DO UPDATE` raises. A `USING (true)` UPDATE policy does
-- not help, because it is the SELECT policy doing the filtering. There is no
-- policy that expresses "you may overwrite this row but never read it".
--
-- So ownership on these two tables is enforced in the repository ONLY —
-- `src/data/notifications.ts` filters every read and every delete by
-- `user_id = viewer`, and `test/notifications.test.ts` asserts that one user
-- cannot see, check or delete another's device. Quirk QN7.
-- ---------------------------------------------------------------------------

-- Same INSERT asymmetry as `notifications`, and for the same reason: the row
-- is created for the RECIPIENT by whoever caused the notification.
ALTER TABLE pending_notification_emails ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE pending_notification_emails FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS pending_notification_emails_select ON pending_notification_emails;--> statement-breakpoint
CREATE POLICY pending_notification_emails_select ON pending_notification_emails FOR SELECT
  USING (user_id = app_current_user_id());--> statement-breakpoint
DROP POLICY IF EXISTS pending_notification_emails_insert ON pending_notification_emails;--> statement-breakpoint
CREATE POLICY pending_notification_emails_insert ON pending_notification_emails FOR INSERT
  WITH CHECK (app_current_user_id() IS NOT NULL);--> statement-breakpoint
DROP POLICY IF EXISTS pending_notification_emails_delete ON pending_notification_emails;--> statement-breakpoint
CREATE POLICY pending_notification_emails_delete ON pending_notification_emails FOR DELETE
  USING (user_id = app_current_user_id());
