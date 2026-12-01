-- ===========================================================================
-- PER-USER FEATURE FLAGS — how an experiment reaches SOME people
-- ===========================================================================
--
-- The per-user twin of `group_features` (0046), and read that file first:
-- every argument it makes — a table rather than a column, free text rather
-- than an enum, an absent row meaning off, the pair as the identity — holds
-- here unchanged.
--
-- The first user is the news feed (OSO-854). It shipped as a per-browser
-- opt-in on the settings page, which meant ANY member who found that page
-- could switch it on. This table is the operator's half: a site admin grants
-- the experiment to named people, and only they see the setting at all. The
-- opt-in itself stays in the browser — see `next-app/lib/experiments.ts`.

CREATE TABLE IF NOT EXISTS user_features (
  user_id     bigint NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  feature     text NOT NULL,
  enabled     boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, feature)
);--> statement-breakpoint

GRANT SELECT, INSERT, UPDATE, DELETE ON user_features TO theta_app;--> statement-breakpoint

-- ===========================================================================
-- RLS — READ YOUR OWN, WRITE LIKE STAFF
-- ===========================================================================
--
-- READ: a person reads their own rows, because `GET /me` reports what they
-- have been granted, and the client hides the settings page without it.
-- Nobody else's: which experiments a stranger is in is not something another
-- member has a use for. Staff read every row, for the admin card.
--
-- WRITE is `app_is_staff()` alone, for the reason 0046 gives: if the person
-- could grant it to themselves it would not be an operator-controlled
-- experiment, it would be the localStorage toggle it already was.

ALTER TABLE user_features ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE user_features FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS user_features_read ON user_features;--> statement-breakpoint
CREATE POLICY user_features_read ON user_features FOR SELECT
  USING (user_id = app_current_user_id() OR app_is_staff());--> statement-breakpoint
DROP POLICY IF EXISTS user_features_write ON user_features;--> statement-breakpoint
CREATE POLICY user_features_write ON user_features FOR ALL
  USING (app_is_staff())
  WITH CHECK (app_is_staff());
