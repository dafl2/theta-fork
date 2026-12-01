-- ===========================================================================
-- "I APPEN": THE BELL GETS ITS OWN SWITCH PER CATEGORY (OSO-1298)
-- ===========================================================================
--
-- Until now the 🔔 list showed exactly what the phone was pushed
-- (drizzle/0095): `in_bell` was the push decision. Each category now has a
-- third switch next to Push and E-mail. Off, the category's rows are still
-- written when push or e-mail wants them, with `in_bell` false, so they are
-- neither listed nor counted in the badge.
--
-- EXPAND ONLY. New columns with constant defaults (a catalog change, not a
-- rewrite); the previous build ignores them.
--
-- THE BACKFILL COPIES PUSH, so no existing bell changes on deploy: a member
-- who switched push off for reactions has not seen reactions in the bell, and
-- still does not. A member with no row gets the column defaults, which are
-- push's: on, posts off (a bell row per post in every group would be the
-- loudest default the app could pick, as `push_posts` explains).
--
-- No `in_app_messages`: a direct message has its own inbox and never a bell row.
ALTER TABLE "notification_preferences"
  ADD COLUMN IF NOT EXISTS "in_app_activity" boolean DEFAULT true NOT NULL,
  ADD COLUMN IF NOT EXISTS "in_app_reactions" boolean DEFAULT true NOT NULL,
  ADD COLUMN IF NOT EXISTS "in_app_mentions" boolean DEFAULT true NOT NULL,
  ADD COLUMN IF NOT EXISTS "in_app_groups" boolean DEFAULT true NOT NULL,
  ADD COLUMN IF NOT EXISTS "in_app_events" boolean DEFAULT true NOT NULL,
  ADD COLUMN IF NOT EXISTS "in_app_moderation" boolean DEFAULT true NOT NULL,
  ADD COLUMN IF NOT EXISTS "in_app_posts" boolean DEFAULT false NOT NULL,
  ADD COLUMN IF NOT EXISTS "in_app_invites" boolean DEFAULT true NOT NULL;--> statement-breakpoint
UPDATE "notification_preferences" SET
  "in_app_activity" = "push_activity",
  "in_app_reactions" = "push_reactions",
  "in_app_mentions" = "push_mentions",
  "in_app_groups" = "push_groups",
  "in_app_events" = "push_events",
  "in_app_moderation" = "push_moderation",
  "in_app_posts" = "push_posts",
  "in_app_invites" = "push_invites";
