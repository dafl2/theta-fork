-- ===========================================================================
-- WHAT A MEMBER WANTS TO HEAR ABOUT IN *THIS* GROUP — OSO-395
-- ===========================================================================
--
-- The group header gets a bell, and the bell needs somewhere to put the four
-- answers it asks for: new posts, all activity (posts + comments), new events,
-- and whether the group is in the daily digest.
--
-- FOUR NULLABLE BOOLEANS, `NULL` = INHERIT. Exactly the semantics
-- `push_override` / `email_override` have carried since 0000, so there is one
-- rule on this table rather than two, and an existing row means the same thing
-- after this migration as before it: four nulls is "I have said nothing about
-- any of these", which is what every row currently in the table means.
--
-- `muted` STAYS, AND IT STAYS ON TOP. It IS the "Lydløs" preset — the
-- short-circuit in shouldSendPush/shouldSendEmail and the digest's
-- muted-group list keep working unchanged, and no existing row is migrated
-- into the new columns. The tri-states sit UNDERNEATH it: a muted group is
-- silent whatever they say, including `digest_override = true`.
--
-- WHY `posts` AND `comments` ARE SEPARATE COLUMNS when the account-wide
-- switch is a single `posts` category: "nye opslag" and "al aktivitet" are the
-- two settings members actually ask for, and the difference between them is
-- per-group by nature — you follow one busy group's headlines and every word
-- of a quiet one. Account-wide, a second pair of channel switches for the same
-- category would be a distinction nobody makes once.
ALTER TABLE "group_notification_overrides"
  ADD COLUMN "posts_override" boolean,
  ADD COLUMN "comments_override" boolean,
  ADD COLUMN "events_override" boolean,
  ADD COLUMN "digest_override" boolean;--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- THE ACCOUNT-WIDE `posts` CATEGORY — the seventh pair on this table
-- ---------------------------------------------------------------------------
--
-- The two new notification types (`post_created`, `group_comment`) needed a
-- category of their own. Reusing `groups` would have been silent consent
-- laundering: every member with `push_groups = true` agreed to hear about
-- MEMBERSHIP events — approvals, requests, accepted invitations — and would
-- have started getting a ping per post without touching a setting.
--
-- BOTH DEFAULT FALSE, and they are the only pair on this table that does. A
-- notification per post is the most annoying default a community app can pick,
-- the daily digest already covers "what happened in your groups", and the bell
-- in the group header is the opt-in. Restated in DEFAULT_PREFERENCES
-- (src/modules/notifications/policy.ts) like every other default here.
ALTER TABLE "notification_preferences"
  ADD COLUMN "push_posts" boolean DEFAULT false NOT NULL,
  ADD COLUMN "email_posts" boolean DEFAULT false NOT NULL;
