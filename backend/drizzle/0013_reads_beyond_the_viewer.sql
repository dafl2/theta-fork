-- ===========================================================================
-- TWO READS THAT MUST SEE BEYOND THE VIEWER — blockers F-2 and F-3.
-- ===========================================================================
--
-- Hand-written (drizzle-kit generate --custom), additive and idempotent: two
-- SECURITY DEFINER functions and their grants. No table, no column, no policy
-- changes. In particular it does NOT widen the read policy on `memberships` —
-- that policy is the thing standing between an anonymous request and a secret
-- group's member list, and widening it is how the leak in
-- test/acl-rls-backstop.test.ts would come back.
--
-- THE SHARED ROOT CAUSE
-- --------------------
-- Every request runs in ONE transaction with ONE viewer pinned to it
-- (drizzle/0001). That is the whole design, and it is right for the ~200 reads
-- that answer "what may this person see". It is wrong for the two reads below,
-- which are not about the viewer at all:
--
--   F-2  "who administers this group" — a ROUTING question. An applicant to a
--        private group is by definition not a member, so `memberships_select`
--        hides the admins from their transaction, `groupAdminIds` came back
--        empty, and a join request to a private or secret group notified
--        NOBODY. The applicant is not being shown the admins; the server is
--        deciding whose bell to ring.
--
--   F-3  "how many members does this group have" — an AGGREGATE. The same
--        policy made the correlated `count(*)` in `src/data/groups.ts` return
--        0 for a non-member, so a private group's shell — which exists
--        precisely so a stranger can decide whether to apply — advertised
--        itself as empty, and `?sort=largest` sorted every private group last.
--
-- WHY A FUNCTION AND NOT A POLICY, AND NOT THE ADMIN CONNECTION
-- ------------------------------------------------------------
-- A policy cannot express either of these: both need MORE than the viewer may
-- see, and a policy can only ever describe what the viewer may see. Handing
-- the route the BYPASSRLS connection would work and is exactly the escape
-- hatch drizzle/0005 refuses — it is unguarded, it is a second transaction, and
-- a notification written on it would survive a rolled-back join.
--
-- A SECURITY DEFINER function is the idiom this schema already uses for the
-- same shape of problem (`app_invite_by_token_hash`, drizzle/0002): a NARROW,
-- named, auditable hole with its inputs and its outputs both written down,
-- callable only by `theta_app`, rather than a widened policy that lets every
-- forgotten query through.
--> statement-breakpoint

-- --- F-2: the recipient list ------------------------------------------------
--
-- RETURNS USER IDS AND NOTHING ELSE. No name, no email, no role, no row — so
-- the worst a caller can learn is that some user id administers some group id,
-- and the only caller (`src/data/producers.ts#groupAdminIds`, reached from
-- `notifyMembershipRequested`) turns them straight into `notifications.user_id`
-- values, which each recipient's own SELECT policy then guards.
--
-- NEVER SERIALIZE THE RESULT. If a route ever wants to SHOW who administers a
-- group, it must read `memberships` through the policy like everything else and
-- get the empty list a non-member is owed.
--
-- Considered and rejected: narrowing it further to "only if the caller holds a
-- pending row on this group", the way 0002 narrows its lookup to a token
-- holder. It would work today because both join paths insert the pending row
-- first — which is precisely the objection: it would encode one caller's
-- statement ORDER into the database, and the second producer that needs a
-- recipient list would silently get an empty one.
CREATE OR REPLACE FUNCTION app_group_admin_ids(p_group_id bigint)
  RETURNS SETOF bigint
  LANGUAGE sql STABLE SECURITY DEFINER PARALLEL SAFE
  SET search_path = public, pg_temp
AS $$
  SELECT m.user_id
    FROM memberships m
   WHERE m.group_id = p_group_id
     AND m.status   = 'active'
     AND m.role     = 'admin'
   ORDER BY m.user_id
$$;--> statement-breakpoint

COMMENT ON FUNCTION app_group_admin_ids(bigint) IS
  'Notification ROUTING: the user ids of a group''s active admins, regardless '
  'of the viewer. SECURITY DEFINER because an applicant to a private group is '
  'not a member and memberships_select correctly hides the admins from them '
  '(blocker F-2). Returns ids only, and the result must never be serialized.';--> statement-breakpoint

REVOKE ALL ON FUNCTION app_group_admin_ids(bigint) FROM PUBLIC;--> statement-breakpoint

-- --- F-3: the aggregate -----------------------------------------------------
--
-- A COUNT IS NOT A ROW. This returns one integer and can never name a member,
-- so it gives away nothing `member_count` was not always meant to say — the
-- displayed figure on a private group's shell, next to the "ask to join"
-- button that is the shell's whole reason for existing.
--
-- IT STILL HONOURS THE ONE RULE THAT MATTERS. `src/db/visibility.ts` states it
-- explicitly: a non-member must not learn that a secret group exists, "not
-- from a listing, not from a 403 that differs from a 404, not from a slug
-- lookup, NOT FROM A MEMBER COUNT". So the function answers 0 for a group the
-- viewer may not know exists — the same test `groups_select` applies, written
-- flat here for the reason 0006 measured: a nested SECURITY DEFINER call cannot
-- be inlined and costs ~25 us PER ROW, and this one is a per-row projection on
-- a listing that can reach 30,000 rows.
--
-- The guard is belt-and-braces rather than load-bearing: every caller in
-- `src/data/groups.ts` already filters its rows with `groupExists`, so a secret
-- group never reaches the projection. It is written anyway because the callers
-- are the part that changes.
--
-- NOT MATERIALISED. A count needs no materialisation to be correct, and a
-- second trigger-maintained table would be a second thing that can drift from
-- `memberships`. Note this is not a new per-row cost: the correlated subquery
-- it replaces was itself running the `memberships_select` policy — and
-- therefore two SECURITY DEFINER helpers — once per candidate row.
CREATE OR REPLACE FUNCTION app_group_member_count(p_group_id bigint)
  RETURNS integer
  LANGUAGE sql STABLE SECURITY DEFINER PARALLEL SAFE
  SET search_path = public, pg_temp
AS $$
  SELECT CASE WHEN EXISTS (
    SELECT 1 FROM groups g
     WHERE g.id = p_group_id
       AND g.deleted_at IS NULL
       AND (
         g.privacy_level <> 'secret_group'
         OR EXISTS (
              SELECT 1 FROM effective_memberships em
               WHERE em.group_id = g.id
                 AND em.user_id  = nullif(current_setting('app.user_id', true), '')::bigint
                 AND em.is_content_visible
            )
       )
  ) THEN (
    SELECT count(*)::int FROM memberships m
     WHERE m.group_id = p_group_id
       AND m.status   = 'active'
  ) ELSE 0 END
$$;--> statement-breakpoint

COMMENT ON FUNCTION app_group_member_count(bigint) IS
  'The live active-member count of a group, regardless of the viewer — the '
  'number on a private group''s shell (blocker F-3). SECURITY DEFINER because '
  'memberships_select hides the rows from a non-member and made the count 0. '
  'Answers 0 for a group the viewer may not know exists.';--> statement-breakpoint

REVOKE ALL ON FUNCTION app_group_member_count(bigint) FROM PUBLIC;--> statement-breakpoint

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'theta_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION app_group_admin_ids(bigint) TO theta_app';
    EXECUTE 'GRANT EXECUTE ON FUNCTION app_group_member_count(bigint) TO theta_app';
  END IF;
END $$;--> statement-breakpoint
