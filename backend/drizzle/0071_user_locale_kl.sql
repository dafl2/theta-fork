-- ===========================================================================
-- GREENLANDIC (kl) JOINS THE UI LANGUAGES A PERSON CAN CHOOSE
-- ===========================================================================
--
-- 0066 added `users.locale` with a CHECK naming the two languages of the day.
-- Greenlandic is the third (docs/i18n/README.md, docs/i18n/glossary-kl.md).
--
-- Expand only: the constraint is widened, no row changes, and code that still
-- knows only 'da' and 'en' keeps writing those. A client that reads 'kl' off
-- /me before it knows the value ignores it (`isLocale` guards both): a shipped
-- app falls back to Danish (mobile/app/_layout.tsx), an older web tab keeps
-- the language it already had (next-app/components/LocaleSync.tsx).

ALTER TABLE users
  DROP CONSTRAINT users_locale_known,
  ADD CONSTRAINT users_locale_known CHECK (locale IN ('da', 'en', 'kl'));
