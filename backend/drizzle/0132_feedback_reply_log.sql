-- ===========================================================================
-- THE FEEDBACK REPLY LOG, AND "FIXED – NOT YET TOLD"
-- ===========================================================================
--
-- `feedback_replies`: every reply an admin sends to a feedback's author, in
-- order. `feedbacks.reply_*` kept only the latest, so "thanks, we're on it"
-- and later "it's fixed" overwrote each other. Those columns stay (still the
-- wire's `replySubject`/`replyBody`/`repliedAt`, still written as the latest)
-- and every existing reply is copied in below as the first entry of its log.
--
-- `linear_comment_id`: set once the reply is a comment on the row's Linear
-- issue. NULL = not yet, which is what lets a reply sent BEFORE the issue
-- existed be carried over when it is created or linked. Backfilled rows are
-- left NULL on purpose: the next reply, create or link pushes them too.
--
-- `feedbacks.fixed_at`: when the Linear sync saw the issue COMPLETED.
-- `feedbacks.fix_reply_dismissed_at`: an admin chose not to tell anyone.
-- Together they define the "Fikset – mangler svar" queue
-- (src/data/discovery.ts, `AWAITING_FIX_REPLY`).
--
-- RLS: admin-only, the same `app_is_platform_admin()` that guards triage of
-- `feedbacks` (drizzle/0019). Jobs use the BYPASSRLS admin connection.
--
-- Expand-only: a new table and two nullable columns the previous build never
-- reads.

CREATE TABLE IF NOT EXISTS "feedback_replies" (
	"id" bigint PRIMARY KEY DEFAULT gen_public_id('feedback_replies'::regclass) NOT NULL,
	"feedback_id" bigint NOT NULL,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"replied_by_id" bigint,
	"linear_comment_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "feedbacks" ADD COLUMN IF NOT EXISTS "fixed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "feedbacks" ADD COLUMN IF NOT EXISTS "fix_reply_dismissed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "feedback_replies" ADD CONSTRAINT "feedback_replies_feedback_id_feedbacks_id_fk" FOREIGN KEY ("feedback_id") REFERENCES "public"."feedbacks"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "feedback_replies" ADD CONSTRAINT "feedback_replies_replied_by_id_users_id_fk" FOREIGN KEY ("replied_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "feedback_replies_feedback_id_idx" ON "feedback_replies" USING btree ("feedback_id","created_at");--> statement-breakpoint

INSERT INTO feedback_replies (feedback_id, subject, body, replied_by_id, created_at)
SELECT f.id, coalesce(f.reply_subject, ''), coalesce(f.reply_body, ''), f.replied_by_id, f.replied_at
  FROM feedbacks f
 WHERE f.replied_at IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM feedback_replies r WHERE r.feedback_id = f.id);--> statement-breakpoint

ALTER TABLE feedback_replies ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE feedback_replies FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS feedback_replies_admin ON feedback_replies;--> statement-breakpoint
CREATE POLICY feedback_replies_admin ON feedback_replies FOR ALL
  USING (app_is_platform_admin())
  WITH CHECK (app_is_platform_admin());--> statement-breakpoint

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'theta_app') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON feedback_replies TO theta_app';
  END IF;
END $$;
