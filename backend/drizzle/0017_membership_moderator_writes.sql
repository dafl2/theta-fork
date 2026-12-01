-- ===========================================================================
-- MODERATORS GET A REAL RLS WRITE ARM — ruling O-20a
-- ===========================================================================
--
-- Spec §2.4 gives approve / reject / ban / expel to a group MODERATOR. The
-- policies written in 0006 admit only
--
--     user_id = app_current_user_id()
--     OR app_is_group_admin(group_id)
--     OR app_is_staff()
--
-- and `app_is_group_admin` (0010) matches `effective_role = 'admin'` alone. So
-- a moderator's ban UPDATED ZERO ROWS while `can.moderate` advertised that it
-- would: §1.9's named failure running backwards — the UI offers the action and
-- the database silently refuses it. `groupsRepo.updateMembership` returned
-- `void`, so the route could not even notice.
--
-- The operator ruled: WIDEN THE POLICIES (theta-internal/port/API-V1-BUILD-LOG.md,
-- O-20a). This is that widening, and it is a REAL GRANT: a group moderator
-- gains database-level authority to approve, reject, ban and expel where they
-- previously had none.
--
-- ---------------------------------------------------------------------------
-- THE GRANT IS DELIBERATELY NARROWER THAN "moderators may write memberships"
-- ---------------------------------------------------------------------------
-- The moderator arm is `role = 'member' AND app_is_group_moderator(group_id)`,
-- and the `role = 'member'` half is load bearing twice over:
--
--   * On UPDATE, `USING` tests the OLD row and `WITH CHECK` the NEW one. With
--     the predicate on both, a moderator may only touch a row that is a plain
--     member's AND may only leave it a plain member's. They therefore cannot
--     ban a group's admin or another moderator (privilege escalation by
--     removal), and cannot promote anybody — including themselves — because
--     the new row would fail the CHECK. Role changes stay admin-only, which is
--     what §2.4 says and the one membership operation it does NOT give to a
--     moderator.
--   * On DELETE it means a moderator cannot remove an admin's membership row.
--
-- `app_is_group_moderator` returns true for an ADMIN as well, because an admin
-- is a moderator of everything a moderator is. That arm is redundant with
-- `app_is_group_admin` in these two policies and is kept inside the function
-- so the predicate reads as one question rather than two.
--
-- WRITTEN BY HAND (`drizzle-kit generate --custom`) AND IDEMPOTENT: drizzle-kit
-- does not model policies and must never try to revert them. Every statement is
-- CREATE OR REPLACE / DROP … IF EXISTS, so a re-run is a no-op.
--
-- THE SECOND HALF OF THIS MIGRATION is the invite-state lookup §2.5 needs; see
-- the comment above `app_invite_state_by_token_hash`.
-- ===========================================================================

-- --- who is a moderator here ------------------------------------------------
-- Written FLAT (the viewer read out of `current_setting` rather than through
-- `app_current_user_id()`) for the reason 0006 measured and 0010 repeats: a
-- SECURITY DEFINER function cannot be inlined, so a nested call costs ~25 us
-- PER ROW inside a policy.
--
-- One source of truth: `effective_memberships`, the same table
-- `app_is_group_admin` and `app_effective_role` read, so inheritance is
-- honoured identically (an active admin of the PARENT group moderates the
-- sub-group) and nothing re-derives the rule. This is `access.ts#canModerate`
-- minus its platform-staff arm, which the database deliberately does not know
-- about (§6.1 ruling 3, no ambient superuser).

CREATE OR REPLACE FUNCTION app_is_group_moderator(p_group_id bigint) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER PARALLEL SAFE
  SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM effective_memberships em
     WHERE em.group_id = p_group_id
       AND em.user_id  = nullif(current_setting('app.user_id', true), '')::bigint
       AND em.effective_role IN ('admin', 'moderator')
  )
$$;--> statement-breakpoint

COMMENT ON FUNCTION app_is_group_moderator(bigint) IS
  'True when the viewer moderates this group, inheritance included (an active '
  'admin of the parent group moderates its sub-groups). Ruling O-20a: the '
  'membership write policies carry a moderator arm so that §2.4''s approve / '
  'reject / ban / expel actually land. Admins are included — an admin '
  'moderates everything a moderator does.';--> statement-breakpoint

REVOKE ALL ON FUNCTION app_is_group_moderator(bigint) FROM PUBLIC;--> statement-breakpoint

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'theta_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION app_is_group_moderator(bigint) TO theta_app';
  END IF;
END $$;--> statement-breakpoint

-- --- memberships_update -----------------------------------------------------
-- Everything 0006 admitted, plus the moderator arm. The three original arms are
-- reproduced verbatim — including `app_current_user_id() IS NULL`, which is
-- what lets `POST /theta/signup?invite=` create an account and its first
-- membership inside one transaction that was opened with no viewer.

DROP POLICY IF EXISTS memberships_update ON memberships;--> statement-breakpoint
CREATE POLICY memberships_update ON memberships FOR UPDATE
  USING (
    user_id = app_current_user_id()
    OR app_is_group_admin(group_id)
    OR app_is_staff()
    OR app_current_user_id() IS NULL
    OR (role = 'member' AND app_is_group_moderator(group_id))
  )
  WITH CHECK (
    user_id = app_current_user_id()
    OR app_is_group_admin(group_id)
    OR app_is_staff()
    OR app_current_user_id() IS NULL
    OR (role = 'member' AND app_is_group_moderator(group_id))
  );--> statement-breakpoint

-- --- memberships_delete -----------------------------------------------------

DROP POLICY IF EXISTS memberships_delete ON memberships;--> statement-breakpoint
CREATE POLICY memberships_delete ON memberships FOR DELETE
  USING (
    user_id = app_current_user_id()
    OR app_is_group_admin(group_id)
    OR app_is_staff()
    OR (role = 'member' AND app_is_group_moderator(group_id))
  );--> statement-breakpoint

-- ===========================================================================
-- 410 vs 404 ON A SPENT INVITATION — spec §1.5 / §2.5
-- ===========================================================================
--
-- `GET /invites/token/{token}` must answer 410 for an invitation that has been
-- accepted or declined and 404 for one that never existed.
-- `app_invite_by_token_hash` (0002) deliberately returns NOTHING once
-- `accepted_at` or `declined_at` is set, so the two cases are indistinguishable
-- through it and the route cannot tell "spent" from "unknown".
--
-- 0002 IS LEFT EXACTLY AS IT IS. It is the narrowest hole in the RLS backstop
-- and its contract — "a spent token stops being a capability" — is still true
-- and still what the accept/decline paths depend on. This is a SECOND, even
-- narrower function beside it:
--
--   * keyed on the token hash and nothing else, so it cannot enumerate groups;
--   * it returns NO GROUP COLUMNS AT ALL — not the name, not the slug, not the
--     id — only three timestamps and the invite id. A spent token therefore
--     buys its holder the sentence "this invitation has already been used" and
--     not one byte about the group it was for, which is the whole reason the
--     spent case could not simply be added to 0002's SELECT list;
--   * a group that has been deleted answers as if the invite did not exist,
--     exactly as 0002 does.
--
-- The route calls 0002 first: a LIVE invitation is answered entirely from
-- there. This is consulted only when that returned nothing, to choose between
-- 410 and 404.

CREATE OR REPLACE FUNCTION app_invite_state_by_token_hash(p_token_hash text)
RETURNS TABLE (
  invite_id   bigint,
  accepted_at timestamptz,
  declined_at timestamptz,
  created_at  timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT i.id, i.accepted_at, i.declined_at, i.created_at
  FROM invites i
  JOIN groups g ON g.id = i.group_id
  WHERE i.token_hash = p_token_hash
    AND g.deleted_at IS NULL
$$;--> statement-breakpoint

COMMENT ON FUNCTION app_invite_state_by_token_hash(text) IS
  'Token-keyed state read for GET /api/v1/invites/token/{token}: does this '
  'token name an invitation, and has it been spent? Returns NO group columns, '
  'so a spent token discloses nothing beyond "already used". Keyed on the '
  'token hash only, so it cannot enumerate anything.';--> statement-breakpoint

REVOKE ALL ON FUNCTION app_invite_state_by_token_hash(text) FROM PUBLIC;--> statement-breakpoint

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'theta_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION app_invite_state_by_token_hash(text) TO theta_app';
  END IF;
END $$;--> statement-breakpoint

-- --- the member list's keyset -----------------------------------------------
-- `GET /groups/{ref}/members` pages on (joined_at DESC NULLS LAST, id DESC).
-- The NULLS-LAST half is expressed as `coalesce(joined_at, '-infinity')` so the
-- keyset is one row-value comparison; this index matches that expression so the
-- ordering is an index scan rather than a sort of every membership in the
-- group. `IF NOT EXISTS` keeps the migration idempotent.
CREATE INDEX IF NOT EXISTS memberships_group_joined_idx
  ON memberships (group_id, (coalesce(joined_at, '-infinity'::timestamptz)) DESC, id DESC);


-- ===========================================================================
-- DECLINING AN INVITATION IS A TOKEN CAPABILITY, NOT A SESSION — §2.5
-- ===========================================================================
--
-- §2.5 gives `POST /invites/token/{token}/decline` to anon/user: the holder of
-- the link may refuse it, exactly as the holder of the link may READ it
-- (drizzle/0002). The legacy route required a signed-in viewer whose address
-- matched, so this is a deliberate behaviour change and not an oversight.
--
-- IT NEEDS A FUNCTION, AND HERE IS THE REASON. A decline does two writes: it
-- stamps `invites.declined_at`, and it removes the `invited` MEMBERSHIP ROW
-- the invitation created (otherwise the invitee keeps a row that `can.join`
-- reads and a group they can neither enter nor apply to). `invites_all` admits
-- an anonymous caller — the signup-through-invite flow runs with no viewer —
-- but `memberships_delete` correctly does not, so an anonymous decline left
-- the membership row behind. Every alternative is worse:
--
--   * an anonymous arm on `memberships_delete` would let an unauthenticated
--     request delete membership rows, policed by nothing but application code.
--     That is precisely the shape 0006 exists to remove;
--   * requiring a session narrows the operation below what §2.5 specifies;
--   * leaving the row is a silent inconsistency nobody would notice until an
--     admin wondered why a declined invitee is listed as invited.
--
-- So the capability is expressed the same way 0002 expresses the read: ONE
-- SECURITY DEFINER function, KEYED ON THE TOKEN HASH AND NOTHING ELSE. It
-- cannot be pointed at another group, another membership or another
-- invitation; guessing an input means guessing sha256(HMAC(server secret, id)).
-- It refuses an invitation that is already spent (so a decline cannot undo an
-- acceptance), and it deletes ONLY a row that is still `invited` — never an
-- active membership, never a ban.
--
-- The OUT parameters are prefixed `r_` because plpgsql resolves an unqualified
-- identifier against OUT parameters as well as columns, and `group_id`,
-- `email` and `user_id` all appear as columns in the statements below.

CREATE OR REPLACE FUNCTION app_decline_invite_by_token_hash(p_token_hash text)
RETURNS TABLE (
  r_invite_id   bigint,
  r_group_id    bigint,
  r_group_name  text,
  r_group_slug  text,
  r_email       text,
  r_user_id     bigint,
  r_created_at  timestamptz,
  r_declined_at timestamptz
)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  inv invites%ROWTYPE;
  grp groups%ROWTYPE;
  now_at timestamptz := now();
BEGIN
  SELECT * INTO inv
    FROM invites i
   WHERE i.token_hash = p_token_hash
     AND i.accepted_at IS NULL
     AND i.declined_at IS NULL
   FOR UPDATE;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  SELECT * INTO grp FROM groups g WHERE g.id = inv.group_id AND g.deleted_at IS NULL;
  IF NOT FOUND THEN
    RETURN;
  END IF;

  UPDATE invites SET declined_at = now_at WHERE id = inv.id;

  -- ONLY the placeholder row. An `active` membership (they joined some other
  -- way) and a `banned` one are untouched: declining an invitation is not a
  -- way to leave a group, and it is certainly not a way to clear a ban.
  IF inv.user_id IS NOT NULL THEN
    DELETE FROM memberships m
     WHERE m.group_id = inv.group_id
       AND m.user_id = inv.user_id
       AND m.status = 'invited';
  END IF;

  RETURN QUERY
    SELECT inv.id, grp.id, grp.name, grp.slug, inv.email, inv.user_id,
           inv.created_at, now_at;
END;
$$;--> statement-breakpoint

COMMENT ON FUNCTION app_decline_invite_by_token_hash(text) IS
  'Token-keyed decline for POST /api/v1/invites/token/{token}/decline (§2.5, '
  'anon or user). Stamps declined_at and removes the placeholder `invited` '
  'membership in one statement. Keyed on the token hash only; refuses a spent '
  'invitation; never touches an active or banned membership.';--> statement-breakpoint

REVOKE ALL ON FUNCTION app_decline_invite_by_token_hash(text) FROM PUBLIC;--> statement-breakpoint

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'theta_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION app_decline_invite_by_token_hash(text) TO theta_app';
  END IF;
END $$;


-- ===========================================================================
-- THE MODERATION TABLES: A READ IS GROUP CONTENT, A VERDICT IS A MODERATOR'S
-- ===========================================================================
--
-- Requested by the Moderation domain, which found the hole and deliberately
-- did not fix it in its own code: O-20a puts every policy change of this batch
-- in ONE migration — two migrations touching one policy is how they end up
-- disagreeing.
--
-- 0006 gave both tables `FOR ALL USING (app_can_see_group_content(group_id) OR
-- app_is_staff())`, with the comment "coarser than the routes, deliberately:
-- the routes require a moderator, this requires only content access". That
-- reasoning holds for a READ and not for a WRITE: as it stands, ANY ordinary
-- member of the group may — at the database level — set a verdict on a flag,
-- name themselves its reviewer, and insert or delete banned words. Only
-- application code stops them, which is the shape this whole RLS design exists
-- to remove. It is the mirror of the bug O-20a fixes: there the policy was
-- NARROWER than the route, here it is WIDER.
--
-- THE SPLIT IS NOT "moderator for everything", and the exception is the reason
-- this needs care rather than a search-and-replace:
--
--   SELECT  — group content. A flag names a post, a reason and WHO REPORTED
--             IT; a wordlist is a private group telling you what it is arguing
--             about. Both are group content, exactly as 0006 says.
--   INSERT  — group content, ON `moderation_flags` ONLY. FILING a report is a
--             MEMBER's action (`POST /posts/{id}/flags`), and the automatic
--             wordlist/approval-mode hold inserts a flag AS THE AUTHOR
--             (`contentRepo.flagPostForReview`), who is an ordinary member. A
--             moderator-only INSERT would break both.
--   UPDATE / DELETE — moderator. A VERDICT is the moderator's act.
--   `moderation_words` INSERT — moderator. Editing the wordlist is not a
--             member action on any surface (§2.11 #111 gives all three verbs
--             to `mod`).
--
-- `INSERT … RETURNING` consults the SELECT policy as well, and a member filing
-- a report can see the group's flags, so the returning insert still works.

ALTER TABLE moderation_flags ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE moderation_flags FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS moderation_flags_all ON moderation_flags;--> statement-breakpoint
DROP POLICY IF EXISTS moderation_flags_select ON moderation_flags;--> statement-breakpoint
CREATE POLICY moderation_flags_select ON moderation_flags FOR SELECT
  USING (app_can_see_group_content(group_id) OR app_is_staff());--> statement-breakpoint
DROP POLICY IF EXISTS moderation_flags_insert ON moderation_flags;--> statement-breakpoint
CREATE POLICY moderation_flags_insert ON moderation_flags FOR INSERT
  WITH CHECK (app_can_see_group_content(group_id) OR app_is_staff());--> statement-breakpoint
DROP POLICY IF EXISTS moderation_flags_update ON moderation_flags;--> statement-breakpoint
CREATE POLICY moderation_flags_update ON moderation_flags FOR UPDATE
  USING (app_is_group_moderator(group_id) OR app_is_staff())
  WITH CHECK (app_is_group_moderator(group_id) OR app_is_staff());--> statement-breakpoint
DROP POLICY IF EXISTS moderation_flags_delete ON moderation_flags;--> statement-breakpoint
CREATE POLICY moderation_flags_delete ON moderation_flags FOR DELETE
  USING (app_is_group_moderator(group_id) OR app_is_staff());--> statement-breakpoint

ALTER TABLE moderation_words ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE moderation_words FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS moderation_words_all ON moderation_words;--> statement-breakpoint
DROP POLICY IF EXISTS moderation_words_select ON moderation_words;--> statement-breakpoint
CREATE POLICY moderation_words_select ON moderation_words FOR SELECT
  USING (app_can_see_group_content(group_id) OR app_is_staff());--> statement-breakpoint
DROP POLICY IF EXISTS moderation_words_insert ON moderation_words;--> statement-breakpoint
CREATE POLICY moderation_words_insert ON moderation_words FOR INSERT
  WITH CHECK (app_is_group_moderator(group_id) OR app_is_staff());--> statement-breakpoint
DROP POLICY IF EXISTS moderation_words_update ON moderation_words;--> statement-breakpoint
CREATE POLICY moderation_words_update ON moderation_words FOR UPDATE
  USING (app_is_group_moderator(group_id) OR app_is_staff())
  WITH CHECK (app_is_group_moderator(group_id) OR app_is_staff());--> statement-breakpoint
DROP POLICY IF EXISTS moderation_words_delete ON moderation_words;--> statement-breakpoint
CREATE POLICY moderation_words_delete ON moderation_words FOR DELETE
  USING (app_is_group_moderator(group_id) OR app_is_staff());
