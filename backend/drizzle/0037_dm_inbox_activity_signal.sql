-- ===========================================================================
-- THE DM INBOX LEARNS TO SIGNAL SOMETHING THAT IS NOT A MESSAGE — OSO-549/550
-- ===========================================================================
--
-- Two tickets, one mechanism, and the mechanism is the reason they share a
-- migration:
--
--   OSO-549  "The DM history should show that the name has been changed and it
--             should trigger a notification."
--   OSO-550  "When a user reacts to a DM i sent, i should get a notification."
--
-- Neither event is a message. A rename writes one column on `conversations`; a
-- reaction writes a row in `message_reactions`. Both are invisible in the
-- inbox, because everything the inbox renders is derived from `messages` —
-- and deliberately so: `unreadRows` counts `kind = 'regular'` ONLY, so that
-- "Niels forlod samtalen" cannot read as an unread message. That rule is not
-- being relaxed. `unread_count` keeps meaning "messages I have not read", and
-- this migration adds a SECOND, SEPARATE signal beside it.
--
-- It is NOT a notification. That argument, and the audience the flag is raised
-- for, are written down once — at `signalConversationActivity` in
-- `src/data/dms.ts`.
--
-- ---------------------------------------------------------------------------
-- `conversation_participants.has_unseen_activity` — the signal itself
-- ---------------------------------------------------------------------------
-- One boolean PER SEAT, not per conversation: what "unseen" means is a
-- property of the person looking, exactly as `last_read_message_id` is. It is
-- raised by the write paths (`signalConversationActivity` in src/data/dms.ts,
-- which subtracts the actor's own seat centrally — the equivalent of the
-- `actorId === userId` guard `notify()` enforces) and lowered by
-- `markReadThrough`, the same call that already moves the read marker. There
-- is no second read-marker plumbing: reading a conversation clears both.
--
-- IT IS STORED, NOT DERIVED, and that is a deliberate choice with two reasons.
-- A derived form would have to compare `message_reactions.created_at` against
-- a per-seat timestamp — which is a second read marker, the thing the design
-- explicitly did not want — and it would have to be recomputed by the inbox
-- fingerprint every five seconds per signed-in client. Stored, the flag rides
-- on `conversation_participants.updated_at`, which `inboxFingerprint` ALREADY
-- reads as `max_seat_updated_at`: raising it moves the `?ifChanged=` token for
-- free, so the poll cannot 304 past a signal it has not shown yet.
--
-- DEFAULT false, SO THERE IS NO BACKFILL. Every seat that exists on the day
-- this lands has, by definition, seen nothing new — the feature starts from
-- the next rename and the next reaction. A backfill would also be the exact
-- shape that took stage down this morning (see 0035's header: a bulk UPDATE
-- over a table carrying a FOR EACH ROW trigger). `conversation_participants`
-- carries no triggers, but the cheapest way not to hit that class of bug is
-- not to write the statement: `ADD COLUMN … DEFAULT false` is a constant
-- default, so Postgres stores it as a missing-value and rewrites nothing.
--
-- ---------------------------------------------------------------------------
-- `messages.action_text` — what a system line could not say
-- ---------------------------------------------------------------------------
-- The history half of OSO-549 wants "Niels ændrede samtalens navn til
-- 'Thetas første gruppesamtale'". `action_code` is a KEY into a table of
-- Danish sentences on the client (`SMALL_ACTION_TEXT` in
-- next-app/app/beskeder/MessageBubble.tsx) and every builder in it takes one
-- argument: the subject's display name. The new name is a second one, and it
-- cannot come from anywhere else at render time:
--
--   READING IT OFF THE CONVERSATION WOULD REWRITE HISTORY. Rename a thread
--   twice and both lines would claim the newest name. The line is a record of
--   what happened, so the name it names is frozen into the row that records
--   it.
--
-- One nullable text column, and NULL is meaningful rather than missing:
-- clearing a name is also a rename (§1.7 — `null` puts the participant-list
-- fallback back), and `renamed_conversation` with no `action_text` is what the
-- client renders as "… fjernede samtalens navn". So there is ONE action code
-- for both directions, and the payload says which.
--
-- The CHECK is the column's scope, stated where it cannot be forgotten: a
-- regular message's text is `body_raw`/`body_html`, and a second place for a
-- message to carry words is exactly how the two start disagreeing.
-- ===========================================================================

ALTER TABLE conversation_participants
  ADD COLUMN IF NOT EXISTS has_unseen_activity boolean DEFAULT false NOT NULL;--> statement-breakpoint

ALTER TABLE messages ADD COLUMN IF NOT EXISTS action_text text;--> statement-breakpoint

ALTER TABLE messages DROP CONSTRAINT IF EXISTS messages_action_text_is_systems;--> statement-breakpoint
ALTER TABLE messages ADD CONSTRAINT messages_action_text_is_systems
  CHECK (action_text IS NULL OR kind = 'system');
