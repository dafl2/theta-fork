-- ===========================================================================
-- THE BELL LIST SHOWS WHAT THE PHONE IS PUSHED, AND NOTHING ELSE
-- ===========================================================================
--
-- A notification row is what both the 🔔 list and an e-mail hang off: the
-- pending-email queue references it. A member who chose e-mail but NOT push
-- for a kind of notification still needs the row, for the e-mail — and must
-- not find it in the list, which is to show exactly what their phone would
-- have been pushed.
--
-- `in_bell` says which. DEFAULT true, so every existing row stays listed as it
-- is today, and a constant default is a catalog change, not a table rewrite.
ALTER TABLE "notifications"
  ADD COLUMN IF NOT EXISTS "in_bell" boolean DEFAULT true NOT NULL;
