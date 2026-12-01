-- ===========================================================================
-- A LOGIN LINK REMEMBERS WHERE IT WAS ASKED FOR (OSO-1056)
-- ===========================================================================
--
-- Email-link login is now the default way in, so the link has to land where
-- the person was going (`/login?redirect=…`). `redirect` is a same-site path,
-- checked by `POST /login-codes` before it is stored. Whether the app asked
-- is not stored: it rides in the link itself (`?app=1`), a presentation hint.
--
-- EXPAND-ONLY: one nullable column the previous build never names.

ALTER TABLE email_tokens ADD COLUMN IF NOT EXISTS redirect text;
