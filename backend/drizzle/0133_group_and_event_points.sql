-- ===========================================================================
-- A PRECISE PIN ON A GROUP AND ON AN EVENT (OSO-1342)
-- ===========================================================================
--
-- A group may carry a point next to its area token (`base_location`), and an
-- event a point plus the address label it was picked from. The token stays:
-- it is what the facet, the filters and the profile area read, and a pin never
-- replaces it (theta-internal/plans/superpowers/specs/2026-11-03-group-pins-design.md).
--
-- PLAIN `double precision` COLUMNS, NOT PostGIS. One pair of numbers per row,
-- compared by great-circle distance in SQL (haversine) over a few thousand
-- pinned groups. That needs no extension on the managed Postgres, no geometry
-- type in the data layer and no second thing to restore from a backup; a
-- spatial index would be the answer to a table orders of magnitude larger than
-- this one will be.
--
-- Both-or-neither (`(lat IS NULL) = (lng IS NULL)`, because a plain AND/OR
-- with one NULL side evaluates to NULL and a NULL CHECK passes), and inside a
-- box around Denmark (lat 54.4..57.9, lng 7.9..15.3, Bornholm and Christiansoe
-- included). The request schema (`PointSchema`) refuses the same box with a
-- 422 naming the field, so these CHECKs are the backstop and not the message. Whether a point is inside a
-- kommune is not a SQL question; the route asks `areasAt`.
--
-- Expand-only: nullable columns the previous build never reads or writes. No
-- backfill: existing groups and events have no pin, and a sub-group does not
-- inherit its parent's. The partial index narrows the scan to live pinned
-- groups (and to a future bounding-box prefilter); it cannot serve the
-- ORDER BY haversine, which is computed per row.
ALTER TABLE groups ADD COLUMN IF NOT EXISTS location_lat double precision;
--> statement-breakpoint
ALTER TABLE groups ADD COLUMN IF NOT EXISTS location_lng double precision;
--> statement-breakpoint
ALTER TABLE groups DROP CONSTRAINT IF EXISTS groups_location_point;
--> statement-breakpoint
ALTER TABLE groups ADD CONSTRAINT groups_location_point CHECK (
  (location_lat IS NULL) = (location_lng IS NULL)
  AND (location_lat IS NULL OR (location_lat BETWEEN 54.4 AND 57.9 AND location_lng BETWEEN 7.9 AND 15.3))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS groups_point_idx ON groups (location_lat, location_lng)
  WHERE location_lat IS NOT NULL AND deleted_at IS NULL;
--> statement-breakpoint
ALTER TABLE events ADD COLUMN IF NOT EXISTS location_lat double precision;
--> statement-breakpoint
ALTER TABLE events ADD COLUMN IF NOT EXISTS location_lng double precision;
--> statement-breakpoint
ALTER TABLE events ADD COLUMN IF NOT EXISTS location_address text;
--> statement-breakpoint
ALTER TABLE events DROP CONSTRAINT IF EXISTS events_location_point;
--> statement-breakpoint
ALTER TABLE events ADD CONSTRAINT events_location_point CHECK (
  (location_lat IS NULL) = (location_lng IS NULL)
  AND (location_lat IS NULL OR (location_lat BETWEEN 54.4 AND 57.9 AND location_lng BETWEEN 7.9 AND 15.3))
);
