-- ===========================================================================
-- AUTH DOMAIN — the ONE capability read that RLS cannot express.
--
-- Hand-written (drizzle-kit generate --custom). Additive and idempotent:
-- it creates one SECURITY DEFINER function and grants EXECUTE on it. It
-- touches no table, no policy and no column, so it cannot conflict with
-- another domain's migration.
--
-- THE PROBLEM
-- -----------
-- `GET /theta/invites/:token` is answered for an ANONYMOUS caller — that is the
-- whole point of an emailed invitation: you follow the link before you have an
-- account. It must return the invited group's name and slug
-- (`next-app/lib/api/memberships.ts#validateInviteToken` reads `group_name` and
-- `group_slug`, and `app/invitationer/[token]/page.tsx` renders the name).
--
-- But `groups_select` in 0001 hides a SECRET group from everyone who is not an
-- active member, and the invitee is by definition not a member yet. So a
-- correctly-issued invitation into a secret group would answer "invalid
-- invitation" — the invite feature and the secret-group rule contradict each
-- other, and no per-viewer policy can resolve it, because at that moment there
-- IS no viewer.
--
-- THE RESOLUTION
-- --------------
-- The invite TOKEN is the capability. Holding it is what entitles the caller to
-- learn the group's name and slug — which the invitation email already told
-- them. So the escape hatch is keyed on the token hash and on nothing else:
--
--   * It takes a token HASH, never a group id, so it cannot be used to
--     enumerate groups or to probe whether a given group is secret. Guessing an
--     input means guessing sha256(32 random bytes || SESSION_SECRET).
--   * It returns exactly the five fields the endpoint emits, and never a post,
--     a member, a privacy level or any other group column.
--   * It returns nothing for an invite that is accepted, declined or whose
--     group is deleted, so a spent token stops being a capability.
--
-- Anything wider belongs in a policy, not here. This is the only
-- SECURITY DEFINER function the auth domain adds, and it is deliberately
-- narrower than a policy could be.
-- ===========================================================================

CREATE OR REPLACE FUNCTION app_invite_by_token_hash(p_token_hash text)
RETURNS TABLE (
  invite_id     bigint,
  group_id      bigint,
  group_name    text,
  group_slug    text,
  email         text,
  user_id       bigint,
  invited_by_id bigint,
  created_at    timestamptz,
  updated_at    timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT i.id, g.id, g.name, g.slug, i.email, i.user_id, i.invited_by_id,
         i.created_at, i.updated_at
  FROM invites i
  JOIN groups g ON g.id = i.group_id
  WHERE i.token_hash = p_token_hash
    AND i.accepted_at IS NULL
    AND i.declined_at IS NULL
    AND g.deleted_at IS NULL
$$;--> statement-breakpoint

COMMENT ON FUNCTION app_invite_by_token_hash(text) IS
  'Token-keyed capability read for GET /theta/invites/:token. SECURITY DEFINER '
  'because an invitation into a SECRET group must resolve for a caller who is '
  'not a member and may not even be signed in. Keyed on the token hash only: '
  'it cannot enumerate groups, and it returns nothing once the invite is '
  'accepted or declined.';--> statement-breakpoint

REVOKE ALL ON FUNCTION app_invite_by_token_hash(text) FROM PUBLIC;--> statement-breakpoint

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'theta_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION app_invite_by_token_hash(text) TO theta_app';
  END IF;
END $$;--> statement-breakpoint
