-- ===========================================================================
-- EVENT SERIES — OSO-1283
--
-- "Gentag hver uge / hver 2. uge / hver 3. uge / månedligt, indtil <dato>"
-- creates ordinary, separate events (each with its own sign-ups and
-- discussion) that share `series_id`: the id of the series' first event. There
-- is no series table; the series is the rows that carry its id. A NULL is an
-- event on its own, which is every event written before this.
--
-- `series_repeat` is the rule, kept on every row, so the event page can say
-- "Gentages hver uge til 30. jun." without a second read (the "til" is the
-- series' last remaining date, counted at read time).
--
-- The index serves "the series' dates from this one on" (an edit or a cancel
-- for "Alle kommende") and the group list's "only the next date" filter.
--
-- Expand-only: two nullable columns, a check and a partial index. An older
-- pod never reads them.
-- ===========================================================================

ALTER TABLE events ADD COLUMN series_id bigint;--> statement-breakpoint
ALTER TABLE events ADD COLUMN series_repeat text;--> statement-breakpoint
ALTER TABLE events ADD CONSTRAINT events_series_repeat CHECK ((series_id IS NULL) = (series_repeat IS NULL) AND (series_repeat IS NULL OR series_repeat IN ('weekly', 'biweekly', 'triweekly', 'monthly')));--> statement-breakpoint
CREATE INDEX events_series_idx ON events (series_id, starts_at) WHERE series_id IS NOT NULL AND deleted_at IS NULL;
