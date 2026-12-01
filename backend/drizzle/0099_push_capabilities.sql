-- ===========================================================================
-- WHAT AN INSTALLED APP CAN DRAW (OSO-1028)
-- ===========================================================================
--
-- The app's push token now arrives with what its build can draw. Android
-- builds before OSO-1028 read any `comm` block as a direct message (the
-- "Beskeder" channel, a tap to theta://beskeder/0), so the push job sends a
-- face or a cover to an Android token only when its row says `activity-push`.
--
-- EXPAND-ONLY: a column with a constant default, which Postgres adds without
-- rewriting the table, and which the previous build never names.

ALTER TABLE expo_push_subscriptions
  ADD COLUMN IF NOT EXISTS capabilities text[] DEFAULT '{}' NOT NULL;
