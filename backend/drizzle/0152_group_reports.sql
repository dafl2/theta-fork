-- ===========================================================================
-- OSO-1527: A GROUP CAN BE REPORTED TO THETA'S OWN TEAM
-- ===========================================================================
--
-- `group_reports`: somebody signed in who can see a group reports it to
-- Theta's site admins, never to the group's own admins. One fixed reason and
-- an optional text. The site admins mark it handled or dismissed with a note
-- (`/admin/reports`, beside the DM reports); the reporter then gets a bell row.
--
-- One OPEN report per person per group: a partial unique index on the pending
-- rows, so once a report is closed the same person may report again.
--
-- The status reuses `dm_report_status` (pending, handled, dismissed): the
-- same three states, the same closed-stays-closed rule.
--
-- RLS: the reporter files and reads their own rows (no update or delete), a
-- site admin does anything (`app_is_platform_admin()`, as `feedback_replies`,
-- drizzle/0132). Nobody else, and so never the group's admins. Jobs use the
-- BYPASSRLS connection.
--
-- Expand-only: a new table the previous build never reads.

CREATE TABLE IF NOT EXISTS "group_reports" (
	"id" bigint PRIMARY KEY DEFAULT gen_public_id('group_reports'::regclass) NOT NULL,
	"group_id" bigint NOT NULL,
	"reported_by_id" bigint NOT NULL,
	"reason" text NOT NULL,
	"body" text,
	"status" "dm_report_status" DEFAULT 'pending' NOT NULL,
	"handled_by_id" bigint,
	"handled_at" timestamp with time zone,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "group_reports_reason_check" CHECK ("group_reports"."reason" IN ('spam', 'hateful', 'impersonation', 'other'))
);
--> statement-breakpoint
ALTER TABLE "group_reports" ADD CONSTRAINT "group_reports_group_id_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_reports" ADD CONSTRAINT "group_reports_reported_by_id_users_id_fk" FOREIGN KEY ("reported_by_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "group_reports" ADD CONSTRAINT "group_reports_handled_by_id_users_id_fk" FOREIGN KEY ("handled_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "group_reports_one_open" ON "group_reports" USING btree ("group_id","reported_by_id") WHERE "group_reports"."status" = 'pending';--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "group_reports_status_created_at_idx" ON "group_reports" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "group_reports_reported_by_id_idx" ON "group_reports" USING btree ("reported_by_id");--> statement-breakpoint

ALTER TABLE group_reports ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE group_reports FORCE ROW LEVEL SECURITY;--> statement-breakpoint
-- The reporter may file and read back their own rows, and nothing else: a
-- report is the team's to close, so no UPDATE or DELETE for its author. A
-- platform admin may do anything.
-- The single FOR ALL policy an earlier draft of this file created, should a
-- database have run it.
DROP POLICY IF EXISTS group_reports_all ON group_reports;--> statement-breakpoint
DROP POLICY IF EXISTS group_reports_reporter_select ON group_reports;--> statement-breakpoint
CREATE POLICY group_reports_reporter_select ON group_reports FOR SELECT
  USING (reported_by_id = app_current_user_id());--> statement-breakpoint
DROP POLICY IF EXISTS group_reports_reporter_insert ON group_reports;--> statement-breakpoint
CREATE POLICY group_reports_reporter_insert ON group_reports FOR INSERT
  WITH CHECK (reported_by_id = app_current_user_id());--> statement-breakpoint
DROP POLICY IF EXISTS group_reports_admin ON group_reports;--> statement-breakpoint
CREATE POLICY group_reports_admin ON group_reports FOR ALL
  USING (app_is_platform_admin())
  WITH CHECK (app_is_platform_admin());--> statement-breakpoint

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'theta_app') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON group_reports TO theta_app';
  END IF;
END $$;
