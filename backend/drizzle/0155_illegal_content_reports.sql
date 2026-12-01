-- ===========================================================================
-- OSO-1594: ILLEGAL CONTENT IS REPORTED TO THETA, NOT TO THE GROUP'S ADMINS
-- ===========================================================================
--
-- The Anmeld form now starts with one choice: "Bryder gruppens regler" (the
-- group's admins, as before) or "Ulovligt indhold" (Theta's staff), with one
-- of six categories.
--
-- `content_reports`: a post or a comment reported as illegal. A table of its
-- own and not a row in `moderation_flags`, which every member's RLS reads and
-- whose queue, counts and moderator notifications are the group's. The
-- reporter files and reads their own rows, a site admin does anything
-- (`app_is_platform_admin()`, as `group_reports`, drizzle/0152), and nobody
-- else: never the group's admins or moderators. One report per person per
-- post. The status reuses `dm_report_status`, for the staff's verdicts
-- (OSO-1595).
--
-- THE REPORT OUTLIVES WHAT IT IS ABOUT: deleting a group is a hard delete
-- that takes its posts with it, and an account can be erased. So `post_id`,
-- `root_post_id`, `group_id` and `event_id` carry NO foreign key (public ids,
-- never reused), `kind` and `group_name` are written down when it is filed,
-- and the reporter and the content's author (`reported_user_id`, for "never a
-- report about its reader"; never serialized) are ON DELETE SET NULL.
--
-- `dm_reports.category`: set on a DM report that says the messages are
-- illegal. Such a report is Theta's whatever groups the two share, so the
-- CHECK holds `group_id` NULL with it: the staff queue (drizzle/0131), never
-- a group's. `app_dm_report_keys` already opens a snapshot for staff.
--
-- `dm_reports_unique` becomes one report PER ROUTE: the old index on the
-- reports without a category, and `dm_reports_illegal_unique` on those with
-- one, so a person already reported to a group's admins can still be reported
-- to Theta as illegal content.
--
-- Expand-only: a new table, a nullable column the previous build never reads
-- or writes, and an index that binds the previous build's rows (no category)
-- exactly as before; that build inserts plainly, with no ON CONFLICT on it.

CREATE TABLE IF NOT EXISTS "content_reports" (
	"id" bigint PRIMARY KEY DEFAULT gen_public_id('content_reports'::regclass) NOT NULL,
	"post_id" bigint NOT NULL,
	"root_post_id" bigint NOT NULL,
	"kind" text NOT NULL,
	"group_id" bigint NOT NULL,
	"group_name" text NOT NULL,
	"event_id" bigint,
	"reported_by_id" bigint,
	"reported_user_id" bigint,
	"category" text NOT NULL,
	"body" text,
	"status" "dm_report_status" DEFAULT 'pending' NOT NULL,
	"handled_by_id" bigint,
	"handled_at" timestamp with time zone,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "content_reports_category_check" CHECK ("content_reports"."category" IN ('threats', 'hate_speech', 'child_sexual_material', 'intimate_images', 'fraud', 'other')),
	CONSTRAINT "content_reports_kind_check" CHECK ("content_reports"."kind" IN ('post', 'comment'))
);
--> statement-breakpoint
ALTER TABLE "content_reports" ADD CONSTRAINT "content_reports_reported_by_id_users_id_fk" FOREIGN KEY ("reported_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_reports" ADD CONSTRAINT "content_reports_reported_user_id_users_id_fk" FOREIGN KEY ("reported_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "content_reports" ADD CONSTRAINT "content_reports_handled_by_id_users_id_fk" FOREIGN KEY ("handled_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "content_reports_post_reporter_uniq" ON "content_reports" USING btree ("post_id","reported_by_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "content_reports_reported_by_id_idx" ON "content_reports" USING btree ("reported_by_id");--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "content_reports_reported_user_id_idx" ON "content_reports" USING btree ("reported_user_id");--> statement-breakpoint

ALTER TABLE content_reports ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE content_reports FORCE ROW LEVEL SECURITY;--> statement-breakpoint
-- The reporter may file and read back their own rows, and nothing else. A
-- platform admin may do anything. No arm for a group role, on purpose.
DROP POLICY IF EXISTS content_reports_reporter_select ON content_reports;--> statement-breakpoint
CREATE POLICY content_reports_reporter_select ON content_reports FOR SELECT
  USING (reported_by_id = app_current_user_id());--> statement-breakpoint
DROP POLICY IF EXISTS content_reports_reporter_insert ON content_reports;--> statement-breakpoint
CREATE POLICY content_reports_reporter_insert ON content_reports FOR INSERT
  WITH CHECK (reported_by_id = app_current_user_id());--> statement-breakpoint
DROP POLICY IF EXISTS content_reports_admin ON content_reports;--> statement-breakpoint
CREATE POLICY content_reports_admin ON content_reports FOR ALL
  USING (app_is_platform_admin())
  WITH CHECK (app_is_platform_admin());--> statement-breakpoint

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'theta_app') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON content_reports TO theta_app';
  END IF;
END $$;--> statement-breakpoint

ALTER TABLE dm_reports ADD COLUMN IF NOT EXISTS category text;--> statement-breakpoint
ALTER TABLE dm_reports DROP CONSTRAINT IF EXISTS dm_reports_category_check;--> statement-breakpoint
ALTER TABLE dm_reports ADD CONSTRAINT dm_reports_category_check CHECK (
  category IS NULL OR (group_id IS NULL AND category IN ('threats', 'hate_speech', 'child_sexual_material', 'intimate_images', 'fraud', 'other'))
);--> statement-breakpoint
DROP INDEX IF EXISTS "dm_reports_unique";--> statement-breakpoint
CREATE UNIQUE INDEX "dm_reports_unique" ON "dm_reports" USING btree ("conversation_id","reported_by_id","reported_user_id") WHERE "dm_reports"."category" IS NULL;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "dm_reports_illegal_unique" ON "dm_reports" USING btree ("conversation_id","reported_by_id","reported_user_id") WHERE "dm_reports"."category" IS NOT NULL;
