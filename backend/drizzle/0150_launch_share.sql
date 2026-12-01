-- ===========================================================================
-- OSO-1554: THE LAUNCH PAGE MAKES THE GROUP AND HANDS OVER ITS LINK
-- ===========================================================================
--
-- `/opret-faellesskab` no longer invites anybody. The creator makes the group
-- and shares its open link themselves (OSO-1555), so the request loses the
-- invitee list, the personal message and the co-admin, and the invitations
-- lose the role only the co-admin ever had.
--
-- An anonymous creator now proves the address with a 6-digit CODE typed back
-- into the page (`POST /group-creation-requests/redeem-code`), the mailed
-- link staying as the fallback. The code has login codes' rules (OSO-866):
--
--   `code_hash`        the key-ring HMAC, never the digits. NULL once five
--                      wrong guesses spent it, or a newer request from the
--                      same address superseded it. The link lives on.
--   `code_expires_at`  15 minutes after the request.
--   `failed_attempts`  wrong guesses on this request; summed over the
--                      address's requests of the last 24 hours, the
--                      per-address cap.
--   `..._creator_email_idx`  the redeem finds the address's newest request,
--                      and the cap sums its last day.
--
-- `app_invites_sent_since` and `invites_invited_by_id_created_at_idx` were the
-- per-creator invitation cap (300 a day), dead with the invitations.
--
-- CONTRACT, NOT EXPAND: 0148 is on stage only. Prod applies 0148 and this in
-- one run, before any build that reads what 0148 added; stage's rollout may
-- see a brief window where the previous build reads a dropped column.

DROP INDEX "invites_invited_by_id_created_at_idx";--> statement-breakpoint
DROP FUNCTION IF EXISTS app_invites_sent_since(timestamptz);--> statement-breakpoint
ALTER TABLE "group_creation_requests" ADD COLUMN "code_hash" text;--> statement-breakpoint
ALTER TABLE "group_creation_requests" ADD COLUMN "code_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "group_creation_requests" ADD COLUMN "failed_attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX "group_creation_requests_creator_email_idx" ON "group_creation_requests" USING btree ("creator_email","created_at");--> statement-breakpoint
ALTER TABLE "group_creation_requests" DROP COLUMN "co_admin_email";--> statement-breakpoint
ALTER TABLE "group_creation_requests" DROP COLUMN "invitee_emails";--> statement-breakpoint
ALTER TABLE "group_creation_requests" DROP COLUMN "message";--> statement-breakpoint
ALTER TABLE "invites" DROP COLUMN "role";
