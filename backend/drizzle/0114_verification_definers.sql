-- ===========================================================================
-- EXTERNAL VERIFICATION: THE THREE NARROW READS PAST `user_verifications_own`
-- ===========================================================================
--
-- `user_verifications` is own-rows only (0113), and stays that way: a row
-- carries an external provider's claims — member number, e-mail, positions
-- held. Three flows need to reach past that policy, and each gets a function
-- that returns exactly what the flow needs and nothing else, rather than a
-- wider policy over the claims (src/modules/interop/README.md, "The tables").
--
--   1. AN INBOUND PROVIDER EVENT has no viewer: the provider names its own
--      subject, and Theta must find which user that is before it can act as
--      them. `app_verification_user_for_sub` answers with the user id of the
--      LIVE verification for (provider, subject), or NULL.
--   2. A VERIFICATION CALLBACK must not be blocked by somebody else's REVOKED
--      row for the same external subject — UNIQUE (provider_id, external_sub)
--      still holds it. `app_claim_verification_sub` frees such rows for the
--      current viewer and says whether the subject is held by somebody else's
--      LIVE verification (then it is not the viewer's to take).
--   3. A BADGE SHOWN TO OTHER VIEWERS: `app_verification_badges` returns the
--      provider's `badge_claim` value for live verifications — the one string
--      a provider marks for display — and no other claim.

CREATE OR REPLACE FUNCTION app_verification_user_for_sub(
  p_provider_id bigint,
  p_external_sub text
)
RETURNS bigint
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT uv.user_id
  FROM user_verifications uv
  WHERE uv.provider_id = p_provider_id
    AND uv.external_sub = p_external_sub
    AND uv.revoked_at IS NULL
$$;--> statement-breakpoint

COMMENT ON FUNCTION app_verification_user_for_sub(bigint, text) IS
  'The Theta user whose LIVE verification with this provider has this external '
  'subject, or NULL. For inbound provider events, which have no viewer.';--> statement-breakpoint

REVOKE ALL ON FUNCTION app_verification_user_for_sub(bigint, text) FROM PUBLIC;--> statement-breakpoint

-- VOLATILE: it deletes. Only REVOKED rows of OTHER users, only for the subject
-- the viewer has just proved at the provider (the callback calls it after the
-- ID token verified), and never without a viewer.
CREATE OR REPLACE FUNCTION app_claim_verification_sub(
  p_provider_id bigint,
  p_external_sub text
)
RETURNS boolean
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_me bigint := app_current_user_id();
BEGIN
  IF v_me IS NULL THEN
    RETURN false;
  END IF;
  IF EXISTS (
    SELECT 1 FROM user_verifications
     WHERE provider_id = p_provider_id
       AND external_sub = p_external_sub
       AND user_id <> v_me
       AND revoked_at IS NULL
  ) THEN
    RETURN false;
  END IF;
  DELETE FROM user_verifications
   WHERE provider_id = p_provider_id
     AND external_sub = p_external_sub
     AND user_id <> v_me
     AND revoked_at IS NOT NULL;
  RETURN true;
END
$$;--> statement-breakpoint

COMMENT ON FUNCTION app_claim_verification_sub(bigint, text) IS
  'False when another user holds a LIVE verification for (provider, subject). '
  'Otherwise deletes other users'' REVOKED rows for it and returns true, so the '
  'current viewer may store theirs. Requires a viewer.';--> statement-breakpoint

REVOKE ALL ON FUNCTION app_claim_verification_sub(bigint, text) FROM PUBLIC;--> statement-breakpoint

CREATE OR REPLACE FUNCTION app_verification_badges(p_user_ids bigint[])
RETURNS TABLE (user_id bigint, provider_id bigint, badge text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT uv.user_id, uv.provider_id, uv.claims ->> p.badge_claim
  FROM user_verifications uv
  JOIN verification_providers p ON p.id = uv.provider_id
  WHERE uv.user_id = ANY (p_user_ids)
    AND uv.revoked_at IS NULL
    AND p.badge_claim IS NOT NULL
    AND jsonb_typeof(uv.claims -> p.badge_claim) = 'string'
    AND length(uv.claims ->> p.badge_claim) > 0
$$;--> statement-breakpoint

COMMENT ON FUNCTION app_verification_badges(bigint[]) IS
  'The display badge (the provider''s badge_claim value) of each LIVE '
  'verification of these users. Nothing else from the claims.';--> statement-breakpoint

REVOKE ALL ON FUNCTION app_verification_badges(bigint[]) FROM PUBLIC;--> statement-breakpoint

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'theta_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION app_verification_user_for_sub(bigint, text) TO theta_app';
    EXECUTE 'GRANT EXECUTE ON FUNCTION app_claim_verification_sub(bigint, text) TO theta_app';
    EXECUTE 'GRANT EXECUTE ON FUNCTION app_verification_badges(bigint[]) TO theta_app';
  END IF;
END $$;
