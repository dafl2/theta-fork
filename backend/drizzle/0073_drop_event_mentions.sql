-- ===========================================================================
-- DROP event_mentions — OSO-787, the contract half of OSO-786
-- ===========================================================================
--
-- 0059 added the table for "who is new in this edit". OSO-786 answers that
-- from the old description's own `@[id]` tokens, and that build is on prod, so
-- no build still serving traffic during this rolling deploy reads or writes it.
--
-- The drop also locks `events` and `users` (to remove its foreign keys'
-- triggers). Give up after 5s rather than queue every write to those tables
-- behind a long transaction; the Job fails and can be re-run.

SET LOCAL lock_timeout = '5s';--> statement-breakpoint
DROP TABLE IF EXISTS "event_mentions";
