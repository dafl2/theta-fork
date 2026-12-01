-- ===========================================================================
-- THE SIDE MENU'S OWN ORDER, AND AN UNREAD COUNT THAT CAN START
-- ===========================================================================
--
-- 1. `memberships.menu_position` — where the member put the group in their
--    side menu (1 = top). NULL until they first reorder; until then, and for
--    a group joined after that, `?sort=personal` falls back to favourites
--    first, then the order the groups were joined in. Expand only: nullable,
--    no default, nothing reads it but that sort.
--
-- 2. THE UNREAD COUNT NEVER STARTED. It counted posts newer than
--    `last_visited_at` and was 0 while that was NULL; the web and the app only
--    stamp a visit when the count is above 0. Each waited for the other, so on
--    stage 30 of 122,651 memberships had ever been stamped. The count now
--    falls back to `joined_at`, which is right for a new member — but for an
--    existing one it would turn on a badge holding every post since they
--    joined, years of them. So every active membership that was never
--    stamped is stamped NOW: the count starts at zero for everybody and
--    climbs from the next post on.
--
-- (The effective-memberships trigger now fires only when what it derives
-- from is written — 0084, OSO-942 — so the stamp below is one statement, not
-- a resync per row.)
--
-- SAFE TO RUN TWICE (`IF NOT EXISTS`, and the backfill only
-- touches rows still unstamped): it was numbered 0072, 0079 and 0084 on its
-- branch (main took those numbers meanwhile), and a box that ran it under any
-- of them runs it again under this one.

ALTER TABLE memberships ADD COLUMN IF NOT EXISTS menu_position integer;--> statement-breakpoint

UPDATE memberships
   SET last_visited_at = now()
 WHERE last_visited_at IS NULL
   AND status = 'active';
