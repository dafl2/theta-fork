-- ===========================================================================
-- PERSONAL INVITATION LINKS — OSO-454
-- ===========================================================================
--
-- Any member may make a link that brings a person onto THETA rather than into
-- a group. It may RECOMMEND groups its creator is in, and that is all it does
-- with them: the newcomer joins (public) or applies (closed, Skjult) through
-- the ordinary door, so a member's link never gets anybody past a group's
-- gate (spec 2026-10-09 §3.3).
--
-- ---------------------------------------------------------------------------
-- WHY NOT A ROW IN `group_invite_links` WITH A NULL GROUP
-- ---------------------------------------------------------------------------
-- That table's every rule is about a group: one live link PER GROUP (the
-- partial unique index), admin-only RLS keyed on `group_id`, and activation
-- turning `invited` memberships active for the links followed (0027). A
-- personal link has a creator instead of a group, any number of live ones,
-- and grants nothing at activation. Bending the group table to also mean that
-- would weaken all three at once (spec §3.1: it stays exactly as it is).
--
-- ---------------------------------------------------------------------------
-- THE RECOMMENDED GROUPS ARE AN ARRAY, FIXED AT CREATION
-- ---------------------------------------------------------------------------
-- They never change after the insert (§3.2), they are read whole and in
-- order, and nothing joins INTO them. A join table would be a second write
-- and a second RLS policy for a list nobody edits. No foreign key either: a
-- group that is deleted later simply drops out of the read, which is what
-- §3 asks for anyway (`app_personal_invite_link_groups` below).
--
-- ---------------------------------------------------------------------------
-- WHO CAME IN THROUGH WHICH LINK: TWO COLUMNS ON `users`
-- ---------------------------------------------------------------------------
-- An account is created once, through at most one link, so the record of
-- "who signed up through this link" is `users.invite_link_id` and the person
-- who invited them is `users.invited_by_id`. A join table would hold exactly
-- one row per account and could disagree with them. Both are written by the
-- signup that creates the (still inactive) account; a link's signup COUNT
-- counts only ACTIVATED accounts, as `group_invite_links.joinCount` does — a
-- submitted form is not somebody the link brought in.
--
-- REVOKING IS A STAMP, NOT A DELETE, for the reason 0027 gives: the token is
-- derived from the row id, and the row is also what `invite_link_id` points
-- at. A deleted ACCOUNT takes its links with it (CASCADE), and the people they
-- brought in keep their accounts with the pointers nulled.
--
-- EXPAND-ONLY. New table, new nullable columns, new columns with a default;
-- the previous build serving during the rollout reads none of them.

CREATE TABLE IF NOT EXISTS personal_invite_links (
  id            bigint PRIMARY KEY DEFAULT gen_public_id('personal_invite_links'::regclass),
  created_by_id bigint NOT NULL
    CONSTRAINT personal_invite_links_created_by_id_users_id_fk REFERENCES users(id) ON DELETE CASCADE,
  label         text,
  group_ids     bigint[] NOT NULL DEFAULT '{}',
  token_hash    text NOT NULL,
  revoked_at    timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);--> statement-breakpoint

CREATE UNIQUE INDEX IF NOT EXISTS personal_invite_links_token_hash_key
  ON personal_invite_links (token_hash);--> statement-breakpoint

-- "My links", newest first — the only list there is.
CREATE INDEX IF NOT EXISTS personal_invite_links_created_by_id_idx
  ON personal_invite_links (created_by_id, created_at DESC);--> statement-breakpoint

GRANT SELECT, INSERT, UPDATE, DELETE ON personal_invite_links TO theta_app;--> statement-breakpoint

-- `can_invite`: the kill switch a Theta admin flips on /admin (§3.6). Off,
-- every live link of that person is revoked (`app_revoke_personal_invite_links`)
-- and they cannot make another. The lookup below also reads it, so a link can
-- never resolve while it is off.
ALTER TABLE users ADD COLUMN IF NOT EXISTS can_invite boolean NOT NULL DEFAULT true;--> statement-breakpoint
ALTER TABLE users ADD COLUMN IF NOT EXISTS invited_by_id bigint
  CONSTRAINT users_invited_by_id_users_id_fk REFERENCES users(id) ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE users ADD COLUMN IF NOT EXISTS invite_link_id bigint
  CONSTRAINT users_invite_link_id_personal_invite_links_id_fk
  REFERENCES personal_invite_links(id) ON DELETE SET NULL;--> statement-breakpoint

-- "Har inviteret N" and a link's signup count.
CREATE INDEX IF NOT EXISTS users_invited_by_id_idx
  ON users (invited_by_id) WHERE invited_by_id IS NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS users_invite_link_id_idx
  ON users (invite_link_id) WHERE invite_link_id IS NOT NULL;--> statement-breakpoint

-- "<name> kom på Theta via dit link" is its own switch in the settings (§3.5):
-- push on, email off — the same split the other quiet kinds have (0079).
ALTER TABLE notification_preferences
  ADD COLUMN IF NOT EXISTS push_invites boolean NOT NULL DEFAULT true;--> statement-breakpoint
ALTER TABLE notification_preferences
  ADD COLUMN IF NOT EXISTS email_invites boolean NOT NULL DEFAULT false;--> statement-breakpoint

-- ===========================================================================
-- RLS
-- ===========================================================================
--
-- THE CREATOR, AND NOBODY ELSE, READS AND WRITES THE ROWS. A label ("til
-- mor") is the creator's private note, and the list of who a member has been
-- inviting is theirs. No anonymous arm, unlike 0027's: the public token read
-- and the signup never touch the table — they go through the two functions
-- below, which return no label and no token hash.

ALTER TABLE personal_invite_links ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE personal_invite_links FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS personal_invite_links_own ON personal_invite_links;--> statement-breakpoint
CREATE POLICY personal_invite_links_own ON personal_invite_links FOR ALL
  USING (created_by_id = app_current_user_id())
  WITH CHECK (created_by_id = app_current_user_id());--> statement-breakpoint

-- ===========================================================================
-- THE TOKEN-KEYED CAPABILITY READ
-- ===========================================================================
--
-- The holder of a link may be anonymous or signed in as anybody, so this is
-- the only way to the row — `app_group_invite_link_by_token_hash`'s shape
-- (0027). EVERY RULE THAT MAKES A LINK DEAD LIVES HERE, so a dead link stops
-- resolving for the read and the signup at once: deactivated by its creator,
-- the creator's "Kan invitere" turned off, or the creator's account gone or
-- unable to sign in. Two columns out: the link and its creator.

CREATE OR REPLACE FUNCTION app_personal_invite_link_by_token_hash(p_token_hash text)
RETURNS TABLE (link_id bigint, creator_id bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT l.id, l.created_by_id
  FROM personal_invite_links l
  JOIN users u ON u.id = l.created_by_id
  WHERE l.token_hash = p_token_hash
    AND l.revoked_at IS NULL
    AND u.can_invite
    AND u.active
    AND u.deleted_at IS NULL
    AND (u.suspended_till IS NULL OR u.suspended_till < now())
$$;--> statement-breakpoint

COMMENT ON FUNCTION app_personal_invite_link_by_token_hash(text) IS
  'Token-keyed capability read for a personal invitation link (OSO-454). '
  'Returns nothing for a deactivated link, or one whose creator may not invite '
  '— that IS deactivation and the kill switch.';--> statement-breakpoint

REVOKE ALL ON FUNCTION app_personal_invite_link_by_token_hash(text) FROM PUBLIC;--> statement-breakpoint

-- ===========================================================================
-- THE GROUPS A LINK STILL RECOMMENDS
-- ===========================================================================
--
-- In the creator's order, minus two kinds:
--
--  · a group that has been DELETED since — nothing to show;
--  · a group the creator is NO LONGER AN ACTIVE MEMBER OF. A recommendation
--    is "I am in this, come along"; once they have left, or been expelled, it
--    is not theirs to make. For a Skjult group it would also keep handing its
--    name to strangers on behalf of somebody the group has shown the door.
--
-- SECURITY DEFINER because the second test reads the creator's membership,
-- and the reader — anonymous, or the newcomer — cannot see that row
-- (`memberships_select` has no such arm, and must not grow one). Ids only:
-- the group fields themselves are read through the ordinary `groups_select`
-- policy, which since 0080 admits every live group's shell.

CREATE OR REPLACE FUNCTION app_personal_invite_link_groups(p_link_id bigint)
RETURNS TABLE (group_id bigint)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT g.id
  FROM personal_invite_links l
  CROSS JOIN LATERAL unnest(l.group_ids) WITH ORDINALITY AS x(id, ord)
  JOIN groups g ON g.id = x.id AND g.deleted_at IS NULL
  WHERE l.id = p_link_id
    AND EXISTS (
      SELECT 1 FROM memberships m
       WHERE m.group_id = g.id
         AND m.user_id = l.created_by_id
         AND m.status = 'active'
    )
  ORDER BY x.ord
$$;--> statement-breakpoint

COMMENT ON FUNCTION app_personal_invite_link_groups(bigint) IS
  'The live groups a personal invitation link recommends, in order: deleted '
  'groups and groups its creator is no longer an active member of are left out.';--> statement-breakpoint

REVOKE ALL ON FUNCTION app_personal_invite_link_groups(bigint) FROM PUBLIC;--> statement-breakpoint

-- ===========================================================================
-- THE KILL SWITCH REVOKES (spec §3.6)
-- ===========================================================================
--
-- Turning a member's "Kan invitere" off revokes their live links. It does not
-- merely suspend them, so turning it on again does not bring them back. The
-- admin is not the links' creator, so `personal_invite_links_own` hides the
-- rows from them. The alternative is a staff arm on that policy, which would
-- also let every platform moderator read every member's labels; this function
-- does the one write instead, and refuses anybody who is not staff.

CREATE OR REPLACE FUNCTION app_revoke_personal_invite_links(p_user_id bigint)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  UPDATE personal_invite_links
     SET revoked_at = now(), updated_at = now()
   WHERE created_by_id = p_user_id
     AND revoked_at IS NULL
     AND app_is_staff()
$$;--> statement-breakpoint

REVOKE ALL ON FUNCTION app_revoke_personal_invite_links(bigint) FROM PUBLIC;--> statement-breakpoint

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'theta_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION app_personal_invite_link_by_token_hash(text) TO theta_app';
    EXECUTE 'GRANT EXECUTE ON FUNCTION app_revoke_personal_invite_links(bigint) TO theta_app';
    EXECUTE 'GRANT EXECUTE ON FUNCTION app_personal_invite_link_groups(bigint) TO theta_app';
  END IF;
END $$;
