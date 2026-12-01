-- ===========================================================================
-- OSO-1614: A DM REPORT OUTLIVES THE ACCOUNTS IT NAMES
-- ===========================================================================
--
-- `dm_reports.reported_user_id` and `reported_by_id` were NOT NULL and
-- ON DELETE CASCADE (drizzle/0000), so deleting either account deleted the
-- report: somebody reported for something illegal could make the case go away
-- by deleting their account. A report of a post or a comment already stays
-- (`content_reports`, drizzle/0155). Now a DM report does too: both columns
-- are nullable and ON DELETE SET NULL, and the queues show "Slettet bruger".
--
-- LEFT AS THEY ARE, on purpose: `conversation_id` and `group_id` still
-- cascade, the frozen snapshot is still emptied 90 days after the case is
-- closed (`runPurgeExpiredDataJob`), and `app_delete_account` (drizzle/0122)
-- still destroys the conversation's key once no person is left in it, after
-- which a snapshot cannot be opened by anybody.
--
-- The two unique indexes (drizzle/0155) include both columns, so rows with a
-- NULL in one no longer exclude each other. Nothing files a report with a
-- NULL person, so that binds nothing.
--
-- `app_dm_report_keys` (newest body: drizzle/0135): "never a report about its
-- reader" was `reported_user_id <> viewer`, which is NULL, so refused, once
-- the reported person is gone. IS DISTINCT FROM. RETURNS TABLE unchanged.
--
-- Expand-only. The previous build always writes both columns. Its queues
-- filter `reported_user_id <> viewer` in SQL, so for the length of the
-- rollout it does not list a report whose reported person is gone; it never
-- reads such a row and never fails on one. Safe to run twice.

ALTER TABLE dm_reports ALTER COLUMN reported_user_id DROP NOT NULL;--> statement-breakpoint
ALTER TABLE dm_reports ALTER COLUMN reported_by_id DROP NOT NULL;--> statement-breakpoint
ALTER TABLE dm_reports
  DROP CONSTRAINT IF EXISTS dm_reports_reported_user_id_users_id_fk,
  ADD CONSTRAINT dm_reports_reported_user_id_users_id_fk
    FOREIGN KEY (reported_user_id) REFERENCES public.users(id) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE dm_reports
  DROP CONSTRAINT IF EXISTS dm_reports_reported_by_id_users_id_fk,
  ADD CONSTRAINT dm_reports_reported_by_id_users_id_fk
    FOREIGN KEY (reported_by_id) REFERENCES public.users(id) ON DELETE set null ON UPDATE no action;--> statement-breakpoint

CREATE OR REPLACE FUNCTION app_dm_report_keys(p_report_ids bigint[])
RETURNS TABLE (report_id bigint, conversation_id bigint, dek_wrapped text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT r.id, r.conversation_id, c.dek_wrapped
    FROM dm_reports r
    JOIN conversations c ON c.id = r.conversation_id
   WHERE r.id = ANY (p_report_ids)
     AND c.dek_wrapped IS NOT NULL
     AND app_current_user_id() IS NOT NULL
     AND r.reported_user_id IS DISTINCT FROM app_current_user_id()
     AND (
       app_is_staff()
       OR EXISTS (
         SELECT 1 FROM groups g
           JOIN effective_memberships em
             ON em.group_id = g.id
            AND em.user_id = app_current_user_id()
            AND em.effective_role IN ('admin', 'moderator')
          WHERE g.id = r.group_id
            AND g.deleted_at IS NULL)
     )
$$;
