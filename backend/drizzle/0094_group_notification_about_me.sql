-- ===========================================================================
-- "NÅR DET ANGÅR MIG" BECOMES A SWITCH OF ITS OWN, PER GROUP
-- ===========================================================================
--
-- The group header's bell is four switches now — new posts, new comments, new
-- events, and what concerns you — and the last one had nowhere to live: the
-- replies, mentions and reactions it names only ever followed the account-wide
-- switches, so a group could be told "only what concerns me" but never "not
-- even that".
--
-- NULLABLE, `NULL` = INHERIT, like every other answer on this row, so every
-- existing row means exactly what it meant before. Only `false` is acted on: it
-- silences push and e-mail for those types from this group (policy.ts). There
-- is no "true" that would overrule the account — a member who switched reaction
-- e-mails off account-wide must not get them back by leaving this switch on.
--
-- IF NOT EXISTS so a renumbered branch migration can run twice harmlessly.
ALTER TABLE "group_notification_overrides"
  ADD COLUMN IF NOT EXISTS "about_me_override" boolean;
