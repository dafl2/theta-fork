-- ===========================================================================
-- DM ENCRYPTION, RELEASE A — one data key per conversation
-- (theta-internal/plans/superpowers/specs/2026-09-25-dm-encryption-design.md §1, §2; the plan
-- calls this 0067 — main had taken every number up to 0091 when it landed)
-- ===========================================================================
--
-- `dek_wrapped` is the conversation's 32-byte data key WRAPPED by OpenBao
-- transit key `theta-dm` (or by DM_LOCAL_KEK on stage and dev boxes). The
-- plaintext key exists only in backend/worker memory. NULL means "no key
-- yet" (a conversation from before this release, until its first write or
-- the backfill) or "crypto-shredded" (every participant deleted).
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS dek_wrapped text;--> statement-breakpoint

COMMENT ON COLUMN conversations.dek_wrapped IS
  'The conversation''s data key, wrapped by OpenBao transit key theta-dm '
  '(DM_LOCAL_KEK on stage/dev). NULL: no key yet, or crypto-shredded. '
  'Never the plaintext key.';--> statement-breakpoint

-- `conversations_name_shape` cannot see through ciphertext: a sealed name is
-- 60+ characters of base64url whatever it says. The route still trims and
-- caps at 80 before sealing. Release B narrows this to
-- `name IS NULL OR name LIKE 'dm1.%'`.
ALTER TABLE conversations DROP CONSTRAINT IF EXISTS conversations_name_shape;--> statement-breakpoint
ALTER TABLE conversations ADD CONSTRAINT conversations_name_shape CHECK (
  name IS NULL
  OR name LIKE 'dm1.%'
  OR (btrim(name, E' \t\r\n\f\v') <> '' AND char_length(name) <= 80)
);--> statement-breakpoint

-- A REPORT'S MODERATORS ARE NOT PARTICIPANTS, so `conversations_select`
-- hides the conversation — and its key — from exactly the people who must
-- read the frozen snapshot. This hands out the WRAPPED key (useless without
-- OpenBao, and every unwrap is in its audit log) for the reports the caller
-- may moderate.
--
-- THE GATE IS `canModerateGroup` (src/data/dms.ts), SPELLED THE SAME WAY, so
-- the two cannot drift apart unnoticed: platform staff (`app_is_staff()` is
-- the `isStaff` of src/auth/session.ts — users.admin OR users.moderator); or,
-- for a group that is not deleted, an active direct admin or moderator of it,
-- or an active admin of its PARENT. Written out against `memberships` rather
-- than through `app_is_group_admin`, so it reads line for line against the
-- TypeScript. Plus the rule `findReport` adds on top: a report ABOUT the
-- caller is never theirs to read, however senior they are in the group.
-- Nobody else gets a row. A conversation linked to a group in any other way
-- (a whole-group chat, OSO-890) is not a route to its key: only the report's
-- own `group_id` is.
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
     AND r.reported_user_id <> app_current_user_id()
     AND (
       app_is_staff()
       OR EXISTS (
         SELECT 1 FROM groups g
          WHERE g.id = r.group_id
            AND g.deleted_at IS NULL
            AND (
              EXISTS (
                SELECT 1 FROM memberships m
                 WHERE m.group_id = g.id
                   AND m.user_id = app_current_user_id()
                   AND m.status = 'active'
                   AND m.role IN ('admin', 'moderator'))
              OR EXISTS (
                SELECT 1 FROM memberships m
                 WHERE m.group_id = g.parent_id
                   AND m.user_id = app_current_user_id()
                   AND m.status = 'active'
                   AND m.role = 'admin')))
     )
$$;--> statement-breakpoint

COMMENT ON FUNCTION app_dm_report_keys(bigint[]) IS
  'The wrapped conversation key behind each DM report the caller may moderate '
  '(the canModerateGroup rule: staff, or group admin/moderator, or parent admin; '
  'never a report about the caller). SECURITY DEFINER because moderators are '
  'not participants. DM encryption spec.';--> statement-breakpoint

REVOKE ALL ON FUNCTION app_dm_report_keys(bigint[]) FROM PUBLIC;--> statement-breakpoint

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'theta_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION app_dm_report_keys(bigint[]) TO theta_app';
  END IF;
END $$;
