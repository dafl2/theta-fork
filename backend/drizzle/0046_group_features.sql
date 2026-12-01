-- ===========================================================================
-- PER-GROUP FEATURE FLAGS — how an experiment reaches SOME groups
-- ===========================================================================
--
-- Group bots are the first feature to ship switched off. The reason it needs
-- a flag at all is that the only operator control before this was the
-- `THETA_LLM_*` environment: configure an endpoint and EVERY group admin on
-- the platform could attach a bot to their group. There was no way to try it
-- with three groups. This is that way.
--
-- A TABLE RATHER THAN A COLUMN ON `groups`, because the next experiment
-- should not need another migration, another column and another admin verb —
-- and because a flag nobody set should occupy no storage at all. An absent
-- row means off; that is the default for every group that has never been
-- considered, which is almost all of them.
--
-- `feature` IS FREE TEXT, not an enum. An enum would put every experiment's
-- name in the schema and require a migration to add or retire one, which is
-- exactly the friction a flag exists to avoid. The names in use live in
-- `src/data/group-features.ts` as a TypeScript union, so the application
-- still refuses an unknown one; the database just stores what it is told.
-- A retired experiment is a DELETE, not a migration.
--
-- No `id` column: `(group_id, feature)` IS the identity, and a surrogate key
-- would allow the contradiction this table must not hold — the same feature
-- both on and off for one group.

CREATE TABLE IF NOT EXISTS group_features (
  group_id    bigint NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  feature     text NOT NULL,
  enabled     boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (group_id, feature)
);--> statement-breakpoint

GRANT SELECT, INSERT, UPDATE, DELETE ON group_features TO theta_app;--> statement-breakpoint

-- ===========================================================================
-- RLS — READ LIKE GROUP CONTENT, WRITE LIKE STAFF
-- ===========================================================================
--
-- The two halves differ on purpose, and this is the whole point of the table.
--
-- READ is `app_can_see_group_content` because the flag is not a secret: a
-- group admin has to be able to see WHY the bot admin page is or is not there,
-- and `GET /groups/{ref}/bot` answers out of it. Hiding it would produce a
-- surface that is missing with no stated reason, which is the failure mode
-- this project keeps writing comments about.
--
-- WRITE is `app_is_staff()` alone — NOT `app_can_administer_group`. If a
-- group's own admin could flip it, it would not be an operator-controlled
-- experiment; it would just be a second `group_bots.enabled`, and the
-- platform would be back to "any group admin can switch the LLM on". The
-- separation of who may turn the capability ON (staff) from who may configure
-- and pause it (the group's admin, via `group_bots`) is the design.
--
-- `WITH CHECK` carries the staff test rather than `USING`, so a non-staff
-- reader is not refused a read of a row they may see — USING gates SELECT and
-- the old row of an UPDATE, WITH CHECK gates INSERT and the new row.

ALTER TABLE group_features ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE group_features FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS group_features_read ON group_features;--> statement-breakpoint
CREATE POLICY group_features_read ON group_features FOR SELECT
  USING (app_can_see_group_content(group_id) OR app_is_staff());--> statement-breakpoint
DROP POLICY IF EXISTS group_features_write ON group_features;--> statement-breakpoint
CREATE POLICY group_features_write ON group_features FOR ALL
  USING (app_is_staff())
  WITH CHECK (app_is_staff());--> statement-breakpoint
