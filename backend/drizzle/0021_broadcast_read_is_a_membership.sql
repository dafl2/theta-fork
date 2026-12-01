-- ===========================================================================
-- 0021 — `broadcasts` is COLUMN-GRANULAR: two columns for the badge, the rest
--        for the parent group's admins
-- ===========================================================================
--
-- (The file name is the one this migration shipped under in the branch's
-- journal; its subject changed while it was still untracked. It is left alone
-- so `drizzle/meta/_journal.json` and the folder keep agreeing.)
--
-- ---------------------------------------------------------------------------
-- WHAT drizzle/0019 SHIPPED, AS OPPOSED TO WHAT ITS NOTE SAID
-- ---------------------------------------------------------------------------
--
-- 0019 turned RLS on for `broadcasts` and gave the SELECT policy two arms. The
-- second one was
--
--     EXISTS (SELECT 1 FROM posts p
--              WHERE p.broadcast_id = broadcasts.id
--                AND p.deleted_at IS NULL
--                AND app_can_see_group_content(p.group_id))
--
-- and its note read "to a member of a targeted sub-group it makes the whole
-- ROW selectable". Both halves of that sentence were wrong in the same
-- direction. `app_can_see_group_content` is "public group OR my membership
-- makes its content visible" (drizzle/0010), so the arm is TRUE FOR EVERY
-- VIEWER, INCLUDING AN UNAUTHENTICATED ONE, the moment the fan-out produced a
-- post in a PUBLIC sub-group: the guard said "some produced post is public",
-- which is a property of the BROADCAST, not of the READER. And "the whole ROW"
-- is `filters` — the jsonb naming every targeted sub-group, SECRET ONES
-- INCLUDED — plus `target_count`, which is a cardinality oracle over the same
-- set.
--
-- Measured on a database built from 0000-0020, as `theta_app` with no
-- `app.user_id` set:
--
--     SELECT id FROM groups;                    -- 1, 2, 6, 7 — secret 3 hidden
--     SELECT filters, target_count, status, body_raw
--       FROM broadcasts WHERE id = 10;
--     -- {"targetGroupIds": [2, 3]} | 2 | completed | Body
--
-- `groups_select` correctly hides secret group 3 from that connection, and the
-- broadcast row hands back its id anyway. The id of a secret group is the one
-- fact D7 and quirk Q5 exist to protect.
--
-- ---------------------------------------------------------------------------
-- WHY THE FIRST ATTEMPT AT THIS FILE WAS ON THE WRONG AXIS
-- ---------------------------------------------------------------------------
--
-- The first version of 0021 replaced `app_can_see_group_content(p.group_id)`
-- with `app_is_effective_member(p.group_id)` — same shape, narrower arm — and
-- it was wrong twice over:
--
--   * IT EMPTIED A SHIPPED READ, SILENTLY. Every post read LEFT JOINs this
--     table to build the "Fra <overgruppe>" badge. There are exactly two such
--     joins, named rather than numbered because they live in a file this
--     migration does not own and line numbers there drift every round:
--     `hydrateFeed()` in `src/data/content.ts` — which serves the feed, the
--     group slice AND `GET /posts/{id}` — and `hydrateFlaggedContent()` in
--     the same file, the moderation queue card. Both hand
--     `broadcastId`/`broadcastParentId` to BOTH serializers —
--     `modules/content/serialize-v1.ts` for /api/v1 and
--     `modules/content/serialize.ts` for the legacy /theta surface the
--     deployed UI actually renders — and on to `post.broadcast.parent` and
--     `next-app/components/PostCard.tsx`. So a narrowing here lands on two
--     surfaces, not one. A
--     filtered LEFT JOIN is a NULL, not an error, so the attribution line
--     vanished for every reader who is not a member of the sub-group the mass
--     post landed in — an anonymous visitor to a PUBLIC sub-group, a plain
--     member of the parent (parent membership does not inherit downwards; only
--     parent ADMIN does), a site admin. Measured before this file: of six
--     principals reading a mass post in a PUBLIC sub-group, four lost the
--     badge.
--
--   * IT DID NOT CLOSE THE LEAK IT WAS WRITTEN FOR. A member of ONE targeted
--     sub-group still got the whole row, so `filters` still named the SECRET
--     siblings. The audience went from "everybody" to "everybody the fan-out
--     reached", which is narrower and still wrong: the reader of a mass post
--     in the open sub-group has no business learning that it also went to a
--     group `groups_select` refuses to show them.
--
-- Both defects are the same mistake: RLS IS ROW-LEVEL, AND THIS TABLE'S
-- COLUMNS ARE NOT EQUALLY SENSITIVE. `parent_group_id` is an attribution line
-- on a post the reader is already reading. `filters` is the target list. Any
-- policy that gives them to the same audience is either too tight for the
-- badge or too loose for the target list, and moving the arm up and down only
-- chooses which.
--
-- ---------------------------------------------------------------------------
-- WHAT THIS FILE INSTALLS: THE PRIVILEGE IS THE NARROWING, THE POLICY IS THE
-- ROW
-- ---------------------------------------------------------------------------
--
-- 1. COLUMN PRIVILEGES. `theta_app` — the role EVERY request runs as — may
--    SELECT exactly two columns of `broadcasts`: `id` and `parent_group_id`.
--    Table-level SELECT is revoked. This is the narrowing, and it is enforced
--    by the grant system rather than by a predicate, so it holds against a
--    query nobody reviewed: a forgotten `SELECT *` on this table now RAISES
--    `permission denied for table broadcasts` instead of returning it. Failing
--    loudly is the point — the 0019 defect was a leak that produced no error
--    anywhere.
--
-- 2. THE ROW POLICY GOES BACK TO ADMITTING THE BADGE'S READER, because for
--    `theta_app` the row now IS those two columns. "You may see that this post
--    came from that parent group, if you may see the post" is the whole of
--    what the second arm can now disclose, and that is exactly the sentence
--    the badge needs. `app_can_see_group_content(p.group_id)` is deliberate
--    and not a relapse: an anonymous visitor to a public sub-group MUST get
--    the badge, and that predicate is the one that says so.
--
--    Note what the second arm still cannot leak. The badge's NAME and SLUG do
--    not come from here — `content.ts` joins `groups` for those and
--    `groups_select` guards it, so a mass post from a SECRET parent renders
--    `broadcast.parent = null` for an outsider even though this policy handed
--    over the id. And the id itself is not new: `posts.broadcast_id` is on the
--    same row the reader already has.
--
-- 3. `broadcast_admin_details` — the ONE door to the rest of the row, guarded
--    by `app_is_group_admin(parent_group_id)`, which is the same predicate
--    `canBroadcast` (src/modules/discovery/capabilities.ts) enforces at the
--    route and the same one `broadcasts_insert`/`broadcasts_update` enforce
--    for the writes. `src/data/discovery.ts` reads it for
--    `GET /api/v1/groups/{ref}/broadcasts[/{id}]` and the legacy
--    `/theta/groups/:id/broadcasts*`, which are the only surfaces that carry
--    `targetCount`.
--
--    `filters` REACHES NO WIRE AT ALL TODAY, and the grep behind that sentence
--    is written out because "nothing reads it" is the kind of claim that rots.
--    `grep -rnE 'b\.filters|broadcasts\.filters|filters:|FROM broadcasts'`
--    over backend/src, backend/test, backend/tools, next-app and
--    packages/api-client returns, in full:
--
--      * TWO WRITERS — `src/routes/v1/broadcasts.ts` (the `filters:` field of
--        the `createBroadcast` input, in the `POST /groups/{ref}/broadcasts`
--        handler) and `src/routes/discovery.ts` (the same field in the legacy
--        `POST /theta/groups/:id/broadcasts`). Both write; neither reads back.
--      * `src/data/discovery.ts` — `filters` in the `createBroadcast` INPUT
--        type. `broadcastDetailColumns`, the only read, does NOT select it,
--        so it is absent from `BroadcastRow` and therefore from both
--        serializers (`modules/discovery/serialize-v1.ts#serializeBroadcast`
--        and `modules/discovery/serialize.ts#serializeBroadcast`) and from
--        `next-app/lib/types.ts#Broadcast`, which has six fields and no
--        `filters`.
--      * THE ETL, in the two directions that are not this table:
--        `src/etl/extracts.ts` reads `b.filters` from the SOURCE Discourse
--        database (`theta_broadcasts`), and `src/etl/loaders/groups.ts`
--        writes it here. Both run on `DATABASE_ADMIN_URL` (see
--        `src/etl/target.ts`) — the table owner, to whom a `theta_app` column
--        grant does not apply — and `src/etl/verify.ts`'s `broadcasts` entity
--        compares `target_count`, `title`, `body_raw` and `status`, never
--        `filters`.
--      * ONE TEST, on the `admin` (owner) connection ON PURPOSE:
--        `test/api-v1-broadcasts.test.ts` asserts the row really does record
--        the SECRET sub-group's id — establishing that there is something to
--        leak — before asserting that no application principal can read it
--        back. Its other two `filters` reads go through `theta_app`, and
--        both are assertions ABOUT the refusal: one expects SQLSTATE 42501
--        from the table, the other reads the column through
--        `broadcast_admin_details` as the parent's admin.
--
--    So it is in the view for one reason only: so that the "who did this go
--    to" screen, when somebody builds it, has a door that is already guarded
--    instead of a reason to widen a policy.
--
--    The view is owned by the migration role (table owner, BYPASSRLS) and is
--    `security_invoker = false` ON PURPOSE, spelled out rather than left to the
--    default: it must see rows and columns its caller cannot, so ITS `WHERE`
--    CLAUSE IS THE ENTIRE GUARD. Same idiom, and the same warning, as
--    `effective_memberships_source` (drizzle/0010) and the SECURITY DEFINER
--    functions in drizzle/0013.
--
-- ---------------------------------------------------------------------------
-- WHAT THIS COSTS, STATED RATHER THAN DISCOVERED LATER
-- ---------------------------------------------------------------------------
--
-- A LATER `ALTER TABLE broadcasts ADD COLUMN` LANDS UNREADABLE by `theta_app`.
-- Column grants do not extend themselves and `ALTER DEFAULT PRIVILEGES`
-- (drizzle/0001) only covers new TABLES. That is the correct default for this
-- table — a new column on the fan-out's audit row is far more likely to be a
-- target list than an attribution line — but it is a trap if it is not
-- expected, so: whoever adds a column decides, in their own migration, whether
-- it belongs in the `GRANT SELECT (...)` below (badge-grade, world-readable to
-- anyone who can read a produced post) or in `broadcast_admin_details`
-- (admin-grade). There is no third answer, and forgetting produces a query
-- that raises rather than a column that leaks.
--
-- Considered and rejected: leaving the row policy tight (admins only) and
-- giving `content.ts` the parent id through a narrow view or a SECURITY
-- DEFINER accessor. It reaches the same disclosure and it is a second copy of
-- the rule in a second file — and, measured, the accessor form costs one
-- non-inlinable SECURITY DEFINER call per badged post per feed page, where the
-- policy arm costs one probe of `posts_broadcast_id_group_id_key`
-- (drizzle/0000: UNIQUE (broadcast_id, group_id) WHERE broadcast_id IS NOT
-- NULL) on rows the join already resolved. The column grant expresses "these
-- two columns are public to a reader of the post, the rest are not" in one
-- place, where a grep for `broadcasts` finds it, and it binds every future
-- query without their authors having to know.
--
-- ---------------------------------------------------------------------------
-- NO PLATFORM-ADMIN ARM, ON ANY OF THE THREE POLICIES. THAT IS THE FIX, NOT
-- THE GAP.
-- ---------------------------------------------------------------------------
--
-- The live legacy gate `assertBroadcastable` (src/routes/discovery.ts) asked
-- `app_is_group_admin(id) OR app_is_platform_admin()`, so a site admin who
-- administers no group passed the route check and then met a table with no
-- platform-admin arm: an empty history under a 200, a 404 on the detail, and
-- `42501 new row violates row-level security policy` — an unhandled 500 — on
-- the write. All three reproduced.
--
-- The obvious repair is to add the arm here. It is the wrong one. The fan-out
-- writes POSTS, and `posts_broadcast_insert` (drizzle/0005, restated in 0011)
-- admits them only for `app_is_group_admin(group_id)`, with no staff arm of
-- its own; a platform admin admitted HERE would create a broadcast row that
-- can never produce a post — a progress bar stuck at 0/N with no error, which
-- is the exact failure `src/modules/discovery/capabilities.ts` refuses to ship
-- on the v1 side. Widening `posts_broadcast_insert` too would mean "platform
-- staff may write a post into any private group", which is ruling 3's ambient
-- superuser. Spec §2.13 #129/#130 says "gadmin of the parent". So the GATE
-- moved to `app_is_group_admin` alone, and these policies stay as they are:
-- one rule, in `canBroadcast`, in `assertBroadcastable`, in the view below,
-- and here.
--
-- `app_group_stat_*` is untouched and still admits a platform admin through
-- `app_assert_group_admin` — a dashboard reading counts is not a fan-out
-- writing posts, and `discoveryRepo.isGroupAdmin` keeps matching it.
--
-- ---------------------------------------------------------------------------
-- MEASURED, on a database built 0000-0021 through the real migrator. Parent 1
-- (public, admin = user 1), sub 2 (public, member = user 2), sub 3 (SECRET,
-- member = user 4), outsider 3, parent-only member 7, site admin 5; broadcast
-- 10 with filters {"targetGroupIds":[2,3]}; produced posts 100 (group 2) and
-- 101 (group 3). As `theta_app`, one `SET LOCAL app.user_id` per principal:
--
--   badge (id, parent_group_id) for the reader of PUBLIC post 100
--     anonymous            -> 10 | 1        outsider 3   -> 10 | 1
--     parent member 7      -> 10 | 1        site admin 5 -> 10 | 1
--     sub member 2         -> 10 | 1        parent admin -> 10 | 1
--   filters / target_count, same principals
--     everyone, parent admin 1 INCLUDED -> ERROR 42501 permission denied
--                                        for table broadcasts
--     parent admin 1 (via broadcast_admin_details)
--                                    -> {"targetGroupIds": [2, 3]} | 2
--   a reader who cannot see any produced post — broadcast 11 fanned out into
--   the SECRET group 3 alone, producing post 102 there and nowhere else
--     SELECT id, parent_group_id FROM broadcasts WHERE id = 11
--       anonymous, outsider 3, parent member 7, site admin 5,
--       public-sub member 2                       -> 0 rows
--       secret-sub member 4, parent admin 1       -> 11 | 1
--
-- AND ON BOTH SURFACES, through the server rather than through psql: with the
-- second arm narrowed to a membership, `GET /theta/feed/topics/{post}` as an
-- ANONYMOUS reader answers `broadcast: {id, parent: null}` and
-- `GET /api/v1/posts/{post}` answers the same; with the arm as it stands
-- below both answer `parent: {id, name, slug}`. Both are asserted, in the
-- same loop and for the same seven principals, by
-- test/api-v1-broadcasts.test.ts.
-- ---------------------------------------------------------------------------

-- ------------------------------------------------------------- 1. the policy
DROP POLICY IF EXISTS broadcasts_read ON broadcasts;--> statement-breakpoint
CREATE POLICY broadcasts_read ON broadcasts FOR SELECT
  USING (
    app_is_group_admin(parent_group_id)
    OR EXISTS (
      SELECT 1 FROM posts p
       WHERE p.broadcast_id = broadcasts.id
         AND p.deleted_at IS NULL
         AND app_can_see_group_content(p.group_id)
    )
  );--> statement-breakpoint

COMMENT ON POLICY broadcasts_read ON broadcasts IS
  'Who may see a ROW: the parent group''s admins, and anyone who can see a post the fan-out produced (that arm is what keeps the "Fra <overgruppe>" badge''s LEFT JOIN in src/data/content.ts resolving, including for an anonymous reader of a public sub-group). WHICH COLUMNS they then get is NOT decided here: theta_app holds SELECT on (id, parent_group_id) only, and the rest of the row is reachable exclusively through the view broadcast_admin_details. See drizzle/0021.';--> statement-breakpoint

-- ------------------------------------------------- 2. the column privileges
--
-- Table-level SELECT (granted to `theta_app` by drizzle/0001:132 for every
-- table in the schema) is what makes a column grant a no-op, so it has to go
-- first: PostgreSQL checks the table privilege before the column privileges,
-- and `REVOKE SELECT (filters) …` against a role that still holds
-- `SELECT` on the table changes nothing at all.
REVOKE SELECT ON broadcasts FROM theta_app;--> statement-breakpoint
GRANT SELECT (id, parent_group_id) ON broadcasts TO theta_app;--> statement-breakpoint

-- INSERT / UPDATE are untouched: `broadcasts_insert` and `broadcasts_update`
-- already restrict them to `app_is_group_admin(parent_group_id)`, and the
-- writers need every column. `createBroadcast` asks for `RETURNING id`, which
-- needs SELECT on `id` — granted above — and nothing else; that narrowness is
-- deliberate and load-bearing (see the note on `insertBroadcastPost`, which
-- asks for no RETURNING at all for the same reason).
COMMENT ON COLUMN broadcasts.filters IS
  'Every targeted sub-group id, SECRET ONES INCLUDED — the fact D7/Q5 exist to protect. NOT selectable by theta_app: read it through broadcast_admin_details, which is gated on app_is_group_admin(parent_group_id). drizzle/0021.';--> statement-breakpoint

COMMENT ON COLUMN broadcasts.target_count IS
  'How many sub-groups were targeted — a cardinality oracle over the same set as `filters`, so it carries the same restriction. NOT selectable by theta_app: read it through broadcast_admin_details. drizzle/0021.';--> statement-breakpoint

-- --------------------------------------------------- 3. the parent-admin door
DROP VIEW IF EXISTS broadcast_admin_details;--> statement-breakpoint
CREATE VIEW broadcast_admin_details
  WITH (security_invoker = false) AS
  SELECT b.id,
         b.parent_group_id,
         b.author_id,
         b.title,
         b.body_raw,
         b.filters,
         b.target_count,
         b.status,
         b.created_at,
         b.updated_at
    FROM broadcasts b
   WHERE app_is_group_admin(b.parent_group_id);--> statement-breakpoint

REVOKE ALL ON broadcast_admin_details FROM PUBLIC;--> statement-breakpoint
GRANT SELECT ON broadcast_admin_details TO theta_app;--> statement-breakpoint

COMMENT ON VIEW broadcast_admin_details IS
  'The whole broadcast row, for the parent group''s admins ONLY. security_invoker = false: it runs as its owner and therefore sees past both broadcasts_read and the column grants, so its own WHERE app_is_group_admin(parent_group_id) IS THE ENTIRE GUARD — do not add a column, a join or a UNION to it without re-reading that sentence. It is the only path by which filters and target_count are readable by the application at all. drizzle/0021.';--> statement-breakpoint
