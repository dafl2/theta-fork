-- ===========================================================================
-- A BOT TRACE NAMES THE REPLY IT PRODUCED
-- ===========================================================================
--
-- 0035 wrote one row per reply ATTEMPT and left it unattached: the only way
-- to read a transcript was the group-wide list on the bot admin page, matched
-- to a reply by eye, by timestamp. The transcript control that now sits on
-- each individual bot reply needs the other direction — reply id in,
-- transcript out — so the row points at what it produced.
--
-- NULLABLE, and permanently so for the rows already here: the id did not
-- exist at the moment 0035's job wrote them (it inserted the trace and THEN
-- posted the reply). `job.ts` now posts first and writes the trace second,
-- inside the same transaction, so every row from here on names its reply.
-- Backfilling the old rows would mean guessing by (bot, timestamp) — these
-- are dev-build debug rows, so they are left unattached and the per-reply
-- routes answer 404 for them.
--
-- Exactly one side is set per row, decided by `kind` ("feed" → post_id, "dm"
-- → message_id). Not a CHECK constraint: `kind` is `job.ts`'s payload
-- discriminator written through verbatim, not a domain the database
-- validates, and a debug log is the wrong place to start enforcing one.

ALTER TABLE group_bot_traces
  ADD COLUMN IF NOT EXISTS post_id    bigint REFERENCES posts(id)    ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS message_id bigint REFERENCES messages(id) ON DELETE CASCADE;--> statement-breakpoint

-- UNIQUE, not a plain index. The per-reply routes read at most one row, and
-- one reply holding two transcripts would mean the job ran twice for it.
-- Postgres treats NULLs as distinct, so the unset side of every row — and all
-- of the pre-0036 rows, which set neither — costs nothing under these.
CREATE UNIQUE INDEX IF NOT EXISTS group_bot_traces_post_id_key
  ON group_bot_traces (post_id);--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS group_bot_traces_message_id_key
  ON group_bot_traces (message_id);--> statement-breakpoint

-- ===========================================================================
-- RLS IS UNCHANGED, AND THAT IS THE DECISION, NOT AN OVERSIGHT
-- ===========================================================================
--
-- `group_bot_traces_all` (0035) already admits anyone who can see the group's
-- content, and the per-reply routes deliberately sit at that same floor
-- rather than the admin-only read 0035's own comment predicted: a member who
-- can read the bot's answer can read how it got there. That is the AI
-- transparency this feature exists for — same reason every bot post carries
-- the "AI" badge.
--
-- IT IS A REAL WIDENING ALL THE SAME. A transcript holds more than the reply
-- does: the persona/system prompt, tool arguments, intermediate reasoning.
-- Nothing may go into a persona or a tool result that the group's members are
-- not allowed to read.
