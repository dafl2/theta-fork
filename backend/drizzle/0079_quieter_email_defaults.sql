-- ===========================================================================
-- A NEW MEMBER GETS TWO KINDS OF EMAIL — OSO-925
--
-- The daily digest and direct messages stay on; activity, mentions, groups,
-- events and moderation emails start OFF (reactions and posts already did).
--
-- NEW MEMBERS ONLY, and that is why the INSERT comes first. A member with no
-- preferences row is read as `DEFAULT_PREFERENCES` (policy.ts) — most members
-- have none, a row is only written on their first save — so changing the
-- defaults alone would quietly switch those emails off for everybody who never
-- opened the settings page. Every member who exists now gets a row holding the
-- values they had: the column defaults before this migration. Only the people
-- the digest's implicit arm reaches: a row for a bot, an inactive, staged or
-- deleted account would put it in the row arm. ON CONFLICT because the
-- previous build keeps serving, and saving, while this runs.
-- ===========================================================================

INSERT INTO "notification_preferences" ("user_id")
  SELECT u.id FROM "users" u
   WHERE u.active AND NOT u.staged AND NOT u.is_bot AND u.deleted_at IS NULL
  ON CONFLICT ("user_id") DO NOTHING;--> statement-breakpoint

ALTER TABLE "notification_preferences" ALTER COLUMN "email_activity" SET DEFAULT false;--> statement-breakpoint
ALTER TABLE "notification_preferences" ALTER COLUMN "email_mentions" SET DEFAULT false;--> statement-breakpoint
ALTER TABLE "notification_preferences" ALTER COLUMN "email_groups" SET DEFAULT false;--> statement-breakpoint
ALTER TABLE "notification_preferences" ALTER COLUMN "email_events" SET DEFAULT false;--> statement-breakpoint
ALTER TABLE "notification_preferences" ALTER COLUMN "email_moderation" SET DEFAULT false;
