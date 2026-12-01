-- ===========================================================================
-- NYHEDER TAB (OSO-1075): the opt-in moves to the server, a reader's news
-- settings are stored, and a police case's updates fold into one row.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 1. THE OPT-IN, ON THE GRANT ROW
-- ---------------------------------------------------------------------------
-- Until now the opt-in was per browser (localStorage), so opting in on the
-- phone did nothing on the laptop. It becomes a column beside the grant:
-- `enabled` is the operator's half, `opted_in` the person's. Active = both.
--
-- THE PERSON MAY NOT WRITE THIS ROW. `user_features_write` is staff-only on
-- purpose (0068: a person who could grant themselves an experiment would make
-- it no longer operator-controlled), and RLS is per row, not per column: a
-- policy letting the owner UPDATE would also let them flip `enabled`, or
-- rename `feature` to an experiment nobody granted them. So the one write they
-- may make is this function, which touches `opted_in` on their own GRANTED row
-- and nothing else. It answers whether there was such a row.
--
-- Revoking the grant clears `opted_in` (`setFeature`, src/data/user-features.ts),
-- so a later re-grant starts switched off.

ALTER TABLE user_features
  ADD COLUMN IF NOT EXISTS opted_in boolean NOT NULL DEFAULT false;--> statement-breakpoint

CREATE OR REPLACE FUNCTION app_set_experiment_opt_in(p_feature text, p_on boolean)
  RETURNS boolean
  LANGUAGE sql VOLATILE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
  WITH changed AS (
    UPDATE user_features SET opted_in = p_on
     WHERE user_id = app_current_user_id() AND feature = p_feature AND enabled
    RETURNING 1
  )
  SELECT EXISTS (SELECT 1 FROM changed)
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION app_set_experiment_opt_in(text, boolean) FROM PUBLIC;--> statement-breakpoint

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'theta_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION app_set_experiment_opt_in(text, boolean) TO theta_app';
  END IF;
END $$;--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 2. A READER'S NEWS SETTINGS
-- ---------------------------------------------------------------------------
-- The kommuner they follow and the outlets they muted, both of which used to
-- be in the browser. One row per person; free-text tokens and ids against the
-- consts in src/experiments/news/ (filtered to known ones on write).

CREATE TABLE IF NOT EXISTS news_prefs (
  user_id          bigint PRIMARY KEY,
  kommuner         text[] NOT NULL DEFAULT '{}',
  muted_source_ids text[] NOT NULL DEFAULT '{}',
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT news_prefs_user_id_fkey FOREIGN KEY (user_id)
    REFERENCES users(id) ON DELETE CASCADE
);--> statement-breakpoint

GRANT SELECT, INSERT, UPDATE ON news_prefs TO theta_app;--> statement-breakpoint

-- Yours and nobody else's: staff have no reason to read where a person lives
-- by way of their news settings. The grant check (`news`) is the route's.
ALTER TABLE news_prefs ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE news_prefs FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS news_prefs_own ON news_prefs;--> statement-breakpoint
CREATE POLICY news_prefs_own ON news_prefs FOR ALL
  USING (user_id = app_current_user_id())
  WITH CHECK (user_id = app_current_user_id());--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 3. A POLICE CASE'S FIRST MESSAGE
-- ---------------------------------------------------------------------------
-- Politi Update publishes every update to a case as an item of its own, with
-- the same title and a `#sm-<id>` on the same link. The ingest folds them into
-- one row (keyed on the press-release id, `ritzau:<id>`, because the slug in
-- the link can change), moves `published_at` up
-- to the latest update so the case rises in the list, and keeps the first
-- message's time here. NULL on every row that was never updated.

ALTER TABLE news_items
  ADD COLUMN IF NOT EXISTS first_published_at timestamptz;
