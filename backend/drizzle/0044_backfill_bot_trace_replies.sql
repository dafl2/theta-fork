-- ===========================================================================
-- BACKFILL: point the pre-0036 traces at the replies they produced
-- ===========================================================================
--
-- 0036 left the existing rows unattached and said backfilling them would mean
-- guessing by (bot, timestamp). That was wrong, and the deployed data is what
-- showed it: the old job wrote the trace and posted the reply IN ONE
-- TRANSACTION, and `created_at` defaults to `now()`, which is
-- `transaction_timestamp()` — fixed for the whole transaction. So a trace and
-- its reply do not merely land near each other, they carry the SAME
-- microsecond timestamp. The join below is exact, not approximate.
--
-- IT IS STILL WRITTEN TO REFUSE AMBIGUITY. Two bot replies in one group
-- sharing a timestamp to the microsecond would make the match undecidable, so
-- each side is required to be unique before anything is written: a row that
-- cannot be matched with certainty is left NULL and the per-reply routes go on
-- answering 404 for it, exactly as 0036 intended. The unique indexes on
-- `post_id`/`message_id` are the backstop — this cannot silently give two
-- traces the same reply, it would fail the migration.
--
-- Idempotent (`post_id IS NULL` guards the re-run) and a no-op on any database
-- whose traces are already linked or which has none.

UPDATE group_bot_traces t
   SET post_id = p.id
  FROM posts p
 WHERE t.post_id IS NULL
   AND t.kind = 'feed'
   AND p.author_id = t.bot_user_id
   AND p.group_id = t.group_id
   AND p.created_at = t.created_at
   -- Exactly one candidate post for this trace...
   AND NOT EXISTS (
     SELECT 1 FROM posts p2
      WHERE p2.author_id = t.bot_user_id
        AND p2.group_id = t.group_id
        AND p2.created_at = t.created_at
        AND p2.id <> p.id)
   -- ...and exactly one trace for that post.
   AND NOT EXISTS (
     SELECT 1 FROM group_bot_traces t2
      WHERE t2.bot_user_id = t.bot_user_id
        AND t2.group_id = t.group_id
        AND t2.created_at = t.created_at
        AND t2.id <> t.id);--> statement-breakpoint

-- The DM side. `messages` has no `group_id` — the conversation is the scope —
-- so the bot user and the shared timestamp are the whole key here.
UPDATE group_bot_traces t
   SET message_id = m.id
  FROM messages m
 WHERE t.message_id IS NULL
   AND t.kind = 'dm'
   AND m.author_id = t.bot_user_id
   AND m.created_at = t.created_at
   AND NOT EXISTS (
     SELECT 1 FROM messages m2
      WHERE m2.author_id = t.bot_user_id
        AND m2.created_at = t.created_at
        AND m2.id <> m.id)
   AND NOT EXISTS (
     SELECT 1 FROM group_bot_traces t2
      WHERE t2.bot_user_id = t.bot_user_id
        AND t2.created_at = t.created_at
        AND t2.id <> t.id);--> statement-breakpoint
