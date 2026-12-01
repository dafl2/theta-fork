-- ===========================================================================
-- DM ENCRYPTION, RELEASE B — contract
-- (theta-internal/plans/superpowers/specs/2026-09-25-dm-encryption-design.md §2, §4)
-- ===========================================================================
--
-- Runs only after the backfill (src/db/dm-jobs.ts) reported zero plaintext in
-- production (2026-10-13). From here the database refuses DM text that is not
-- sealed. `''` stays allowed: it is what delete and scrub write. Each CHECK is
-- added NOT VALID and validated separately, so the scan does not hold a lock
-- that blocks writes for its length.
--
-- A database that still holds plaintext DMs fails here, on VALIDATE: run
-- `pnpm dm:backfill` on the previous release first (theta-internal/runbooks/dm-encryption.md).

ALTER TABLE conversations DROP CONSTRAINT IF EXISTS conversations_name_shape;--> statement-breakpoint
ALTER TABLE conversations ADD CONSTRAINT conversations_name_shape
  CHECK (name IS NULL OR name LIKE 'dm1.%') NOT VALID;--> statement-breakpoint
ALTER TABLE conversations VALIDATE CONSTRAINT conversations_name_shape;--> statement-breakpoint

ALTER TABLE messages ADD CONSTRAINT messages_text_sealed CHECK (
  (body_raw IS NULL OR body_raw = '' OR body_raw LIKE 'dm1.%')
  AND (body_html IS NULL OR body_html = '' OR body_html LIKE 'dm1.%')
  AND (action_text IS NULL OR action_text = '' OR action_text LIKE 'dm1.%')
  AND (body_blocks IS NULL OR body_blocks = '[]'::jsonb OR body_blocks ? 'enc')
) NOT VALID;--> statement-breakpoint
ALTER TABLE messages VALIDATE CONSTRAINT messages_text_sealed;--> statement-breakpoint

ALTER TABLE notifications ADD CONSTRAINT notifications_dm_excerpt_sealed CHECK (
  notification_type <> 1016
  OR coalesce(data->>'excerpt', '') = ''
  OR (data->>'excerpt') LIKE 'dm1.%'
) NOT VALID;--> statement-breakpoint
ALTER TABLE notifications VALIDATE CONSTRAINT notifications_dm_excerpt_sealed;--> statement-breakpoint

ALTER TABLE dm_reports ADD CONSTRAINT dm_reports_snapshot_sealed CHECK (
  NOT jsonb_path_exists(messages_snapshot, '$[*] ? (@.text != "" && !(@.text starts with "dm1."))')
) NOT VALID;--> statement-breakpoint
ALTER TABLE dm_reports VALIDATE CONSTRAINT dm_reports_snapshot_sealed;--> statement-breakpoint

ALTER TABLE group_bot_traces ADD CONSTRAINT group_bot_traces_dm_transcript_sealed CHECK (
  kind <> 'dm' OR transcript ? 'enc'
) NOT VALID;--> statement-breakpoint
ALTER TABLE group_bot_traces VALIDATE CONSTRAINT group_bot_traces_dm_transcript_sealed;--> statement-breakpoint

-- Release A kept the two-argument scrub for the build before it (0093).
DROP FUNCTION IF EXISTS app_scrub_deleted_message(bigint, text);
