-- ===========================================================================
-- THE APP-STORE REVIEW ACCOUNT
-- ===========================================================================
--
-- Apple's and Google's reviewers sign in with one shared account, and they
-- walked out of the demo group into real ones. `review_account` keeps such an
-- account in the groups it is already in: every way into another group is
-- refused by the routes, with a sentence (src/modules/users/review-account.ts).
-- A site admin sets it.
--
-- Additive only: a NOT NULL column with a constant default, which Postgres
-- adds without rewriting the table, and a trigger that does nothing until the
-- column is turned on for somebody. Safe to run twice.

ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "review_account" boolean DEFAULT false NOT NULL;--> statement-breakpoint

-- THE BACKSTOP. The routes refuse each way in; this refuses the WRITE, so a
-- path nobody thought of — a new invitation flow, a branch that skips
-- `joinGroup` — cannot put the account in a group either. A row of a review
-- account may not BECOME active or pending: an insert with that status, or
-- an update from any other. A row already active stays writable (a role, a
-- preference, a suspension), and leaving deletes it. 42501, which
-- src/http/errors.ts answers as 403 and reports as a route gate that let
-- something through.
CREATE OR REPLACE FUNCTION app_refuse_review_account_membership() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.status IN ('active', 'pending')
     AND (TG_OP = 'INSERT' OR OLD.status NOT IN ('active', 'pending'))
     AND EXISTS (SELECT 1 FROM users u WHERE u.id = NEW.user_id AND u.review_account) THEN
    RAISE EXCEPTION 'the app-store review account stays in its own groups'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint
REVOKE EXECUTE ON FUNCTION app_refuse_review_account_membership() FROM PUBLIC;--> statement-breakpoint

DROP TRIGGER IF EXISTS memberships_review_account_trg ON memberships;--> statement-breakpoint
CREATE TRIGGER memberships_review_account_trg
  BEFORE INSERT OR UPDATE OF status ON memberships
  FOR EACH ROW EXECUTE FUNCTION app_refuse_review_account_membership();
