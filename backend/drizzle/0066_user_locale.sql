-- ===========================================================================
-- THE UI LANGUAGE A PERSON CHOSE
-- ===========================================================================
--
-- `null` = never chosen (reads as Danish). PATCH /me and signup write it;
-- emails and pushes are rendered in it. See docs/i18n/README.md.
--
-- Additive only: a nullable column, and a CHECK that a null passes.

ALTER TABLE users
  ADD COLUMN locale text,
  ADD CONSTRAINT users_locale_known CHECK (locale IN ('da', 'en'));
