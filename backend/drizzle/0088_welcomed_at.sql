-- ===========================================================================
-- THE WELCOME SCREEN, SHOWN ONCE — OSO-974
-- ===========================================================================
--
-- A new account whose first sign-in finds it in no group is met by a welcome
-- screen (spec 2026-10-09 §2) — on whichever client it signs in to first, and
-- then never again on either, which is why the "shown" fact lives here and not
-- in a browser or on a phone. `welcomed_at` is stamped when a client shows it.
--
-- EVERY ACCOUNT THAT EXISTS TODAY IS MARKED AS WELCOMED. The screen is for
-- newcomers; an existing member who happens to be in no group has had the
-- feed's own welcome card all along and must not be greeted as new.
--
-- EXPAND-SAFE. A nullable column and a backfill; the previous build reads
-- neither. An account it creates during the rollout gets NULL, which is the
-- right answer for an account created today.

ALTER TABLE users ADD COLUMN IF NOT EXISTS welcomed_at timestamptz;--> statement-breakpoint

UPDATE users SET welcomed_at = now() WHERE welcomed_at IS NULL;
