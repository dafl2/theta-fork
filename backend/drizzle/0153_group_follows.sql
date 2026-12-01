-- ===========================================================================
-- OSO-1524: A DISCREET "FØLG" ON PUBLIC GROUPS
-- ===========================================================================
--
-- `group_follows`: somebody signed in follows a PUBLIC group to read along in
-- their home feed without being a member. Feed only: no notifications, no
-- writing of any kind, only the group itself (not its sub-groups). Grilled
-- with Niels 17 Nov 2026.
--
-- RLS: a row is its follower's alone. Nobody else may read one, not the
-- group's admins and not platform staff: "ingen kan se, hvem der følger en
-- gruppe, og der vises intet antal". So there is no admin arm at all.
--
-- TWO TRIGGERS KEEP A FOLLOW FROM OUTLIVING ITS PREMISE, whatever path the
-- change takes (a join, an approval, an invitation, a parent join through a
-- sub-group; a settings save, a move):
--   * a membership becoming ACTIVE ends the follow (and it does not come back
--     when they leave);
--   * the group stops being public to everyone (privacy level, a members-only
--     sub-group) or is deleted: every follow of it is removed, silently.
-- SECURITY DEFINER because the writer is often not the follower (an admin
-- approving, an admin changing the privacy level), and RLS would hide the row.
--
-- Expand-only: a new table and two new triggers the previous build never
-- trips over (it never writes a follow, and the triggers only delete them).

CREATE TABLE IF NOT EXISTS "group_follows" (
	"user_id" bigint NOT NULL,
	"group_id" bigint NOT NULL,
	"last_visited_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "group_follows_pkey" PRIMARY KEY("user_id","group_id")
);
--> statement-breakpoint
ALTER TABLE "group_follows" ADD CONSTRAINT "group_follows_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_follows" ADD CONSTRAINT "group_follows_group_id_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "group_follows_group_id_idx" ON "group_follows" USING btree ("group_id");--> statement-breakpoint

ALTER TABLE group_follows ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE group_follows FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS group_follows_own ON group_follows;--> statement-breakpoint
CREATE POLICY group_follows_own ON group_follows FOR ALL
  USING (user_id = app_current_user_id())
  WITH CHECK (user_id = app_current_user_id());--> statement-breakpoint

CREATE OR REPLACE FUNCTION group_follows_end_on_join() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
BEGIN
  DELETE FROM group_follows WHERE user_id = NEW.user_id AND group_id = NEW.group_id;
  RETURN NULL;
END
$$;--> statement-breakpoint

DROP TRIGGER IF EXISTS memberships_end_follow_trg ON memberships;--> statement-breakpoint
CREATE TRIGGER memberships_end_follow_trg
  AFTER INSERT OR UPDATE OF status ON memberships
  FOR EACH ROW WHEN (NEW.status = 'active')
  EXECUTE FUNCTION group_follows_end_on_join();--> statement-breakpoint

CREATE OR REPLACE FUNCTION group_follows_end_on_closing() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
BEGIN
  DELETE FROM group_follows WHERE group_id = NEW.id;
  RETURN NULL;
END
$$;--> statement-breakpoint

DROP TRIGGER IF EXISTS groups_end_follows_trg ON groups;--> statement-breakpoint
CREATE TRIGGER groups_end_follows_trg
  AFTER UPDATE OF privacy_level, audience, parent_id, deleted_at ON groups
  FOR EACH ROW WHEN (
    NEW.privacy_level <> 'public_group'
    OR (NEW.parent_id IS NOT NULL AND NEW.audience = 'members_only')
    OR NEW.deleted_at IS NOT NULL
  )
  EXECUTE FUNCTION group_follows_end_on_closing();--> statement-breakpoint

REVOKE ALL ON FUNCTION group_follows_end_on_join() FROM PUBLIC;--> statement-breakpoint
REVOKE ALL ON FUNCTION group_follows_end_on_closing() FROM PUBLIC;--> statement-breakpoint

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'theta_app') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON group_follows TO theta_app';
  END IF;
END $$;
