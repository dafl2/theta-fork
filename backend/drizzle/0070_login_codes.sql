-- ===========================================================================
-- LOG IN WITH A CODE FROM YOUR EMAIL  (OSO-866)
-- ===========================================================================
--
-- One mail carries a LINK (the 64-hex token, `token_hash` as for every other
-- emailed token) and a 6-digit CODE for the app, where a link opens the
-- browser rather than the app. Both live on one `email_tokens` row of scope
-- 'login', so spending either spends both.
--
-- `code_hash` is `hashToken(code)`, never the code. Only 'login' rows carry
-- one, and it is NOT unique: six digits collide across accounts, so a code is
-- always looked up through the account the caller names.
--
-- `failed_attempts` counts wrong codes against the row. Five spend it, and the
-- sum over an account's rows from the last 24 hours is the daily cap — kept
-- in Postgres rather than in the per-process rate limiter because the cap has
-- to hold across replicas and restarts. Spent rows stay for 30 days
-- (`LOGIN_DATA_RETENTION_DAYS`), so the sum outlives the window it covers.
--
-- Additive only: the previous build neither reads nor writes either column,
-- and never sees a 'login' row. The new enum value is not USED in this
-- migration, which is what lets `ADD VALUE` run inside the migrator's
-- transaction.
ALTER TYPE email_token_scope ADD VALUE IF NOT EXISTS 'login';--> statement-breakpoint
ALTER TABLE email_tokens ADD COLUMN code_hash text;--> statement-breakpoint
ALTER TABLE email_tokens ADD COLUMN failed_attempts integer NOT NULL DEFAULT 0;
