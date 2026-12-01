-- ===========================================================================
-- AN EVENT SIGN-UP RIDES ON ITS CONFIRMATION MAIL (OSO-785)
-- ===========================================================================
--
-- The anonymous sign-up form on a public event with open sign-up mails a link
-- and records nothing else: the mail is the proof of the address. What the
-- form asked for is kept on the token the mail carries, and is applied when
-- the token is spent (a 'signup' token for a new address, a 'login' token for
-- an existing one):
--
--   event_id        the event. A real column rather than a path in `redirect`:
--                   the redeem needs the id as data. ON DELETE CASCADE: events
--                   are soft-deleted, so this only fires for a row that is
--                   really gone, and then there is nothing to confirm.
--   join_group_id   the sign-up group the form's box NAMED, or NULL for no
--                   join. Stored, not read at the click, so a sign-up group
--                   changed meanwhile never joins anybody to a group they were
--                   not shown; the redeem joins it only while it is still the
--                   event's sign-up group.
--   first_name,     the name typed into the form, written to the account only
--   last_name       at the click: until then nobody has proved the address,
--                   and a stranger must not name somebody else's account.
--
-- EXPAND-ONLY: nullable columns and an index the previous build never names.

ALTER TABLE email_tokens ADD COLUMN IF NOT EXISTS event_id bigint;--> statement-breakpoint
ALTER TABLE email_tokens ADD COLUMN IF NOT EXISTS join_group_id bigint;--> statement-breakpoint
ALTER TABLE email_tokens ADD COLUMN IF NOT EXISTS first_name text;--> statement-breakpoint
ALTER TABLE email_tokens ADD COLUMN IF NOT EXISTS last_name text;--> statement-breakpoint
ALTER TABLE email_tokens ADD CONSTRAINT email_tokens_event_id_events_id_fk
  FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE email_tokens ADD CONSTRAINT email_tokens_join_group_id_groups_id_fk
  FOREIGN KEY (join_group_id) REFERENCES groups(id) ON DELETE SET NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS email_tokens_event_id_idx ON email_tokens (event_id)
  WHERE event_id IS NOT NULL;
