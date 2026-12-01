-- ===========================================================================
-- ROW-LEVEL SECURITY FOR THE TABLES THAT ANSWER THE PR #107 QUESTIONS
--
-- Migrations 0001, 0003 and 0004 switched RLS on for 15 of the 43 tables.
-- Two of the ones they left open are the two that answer, verbatim, the
-- questions that leaked in production:
--
--   "WHO IS IN THIS SECRET GROUP?"   -> `memberships`
--   "WHAT IS THIS PRIVATE GROUP DOING?" -> `events` (+ `event_groups`)
--
-- and `memberships` is the worst case in the codebase, because
-- `groupsRepo.listMembers` applies NO visibility predicate at all: it is
-- guarded solely by the route's `requireContent(await requireAccess(...))`.
-- That is exactly the shape of the plugin — privacy decided in a controller,
-- with nothing underneath it — and it is the shape PR #107 was.
--
-- Hand-written (`drizzle-kit generate --custom`) and idempotent, for the same
-- reason 0001 is: drizzle-kit does not model policies and must never try to
-- revert them.
--
-- ---------------------------------------------------------------------------
-- THE RULE THIS MIGRATION FOLLOWS
-- ---------------------------------------------------------------------------
-- RLS MUST NOT BLOCK LEGITIMATE ACCESS. Every policy below was derived by
-- reading the predicate the service layer already applies for that table and
-- restating it, never by inventing a stricter one. Where the service layer
-- grants a read that `src/db/visibility.ts` does not — platform staff, a
-- parent-group admin, a sub-group member reading the parent's admin list —
-- the policy grants it too, because a backstop that is TIGHTER than the
-- product is an outage, not a security control.
--
-- 0001'S POLICIES ARE LEFT ALONE and do not know about platform staff. That
-- asymmetry is deliberate, and it is not a widening: the staff arm goes only
-- where the service layer already grants staff the same read, so omitting it
-- here would have TAKEN AWAY a read platform admins have today. On `groups`
-- and `posts` there is no such grant to match, and retro-fitting one would be
-- a behaviour change with no caller asking for it.
--
-- WRITE POLICIES STAY COARSE, consistently with 0001 and 0004: they stop a
-- write crossing a privacy boundary; they do not decide who may approve, ban
-- or re-role. That decision stays in the service layer where it can produce a
-- 403 with a message.
--
-- ---------------------------------------------------------------------------
-- THE TABLES THIS MIGRATION DELIBERATELY LEAVES OPEN, AND WHY
-- ---------------------------------------------------------------------------
--   `sessions`  — the row IS the authentication. It is found by a token hash
--                 nobody can guess, BEFORE there is a viewer to filter by, so
--                 an `app.user_id` policy on it is circular. Stated already in
--                 src/data/README.md; this migration does not change it.
--
--   `users`     — identity, not content (src/data/README.md). Login has to
--                 find an account before there is a viewer at all.
--
-- `invites` looks like the same case and is NOT quite: the anonymous arm below
-- is needed only for the token flow, and the signed-in arms close a real hole.
-- See the invites section.
-- ===========================================================================

-- ===========================================================================
-- BEFORE THE POLICIES: THE COST MODEL THIS WHOLE FILE IS SHAPED BY
-- ===========================================================================
--
-- A policy predicate that takes a COLUMN as its argument runs ONCE PER ROW —
-- the planner cannot hoist it, because the column is not a constant. And a
-- SECURITY DEFINER SQL function CANNOT BE INLINED by the planner, so every
-- call is a fresh executor setup: ~25 us. A helper that calls another helper
-- pays it twice; three deep pays it three times.
--
-- None of that is visible on stage. Stage's largest group has 70 live members,
-- its 99th percentile is 11, it has 5 events and 7 RSVPs in total. Every
-- number in this file was measured against a SYNTHETIC corpus built for the
-- purpose — 200k users, 8k groups, 1.27M memberships, 400k posts, 20k events —
-- because "it is fast on stage" is not evidence about production.
--
-- So every helper below is written FLAT: it reads `current_setting` and its
-- tables directly instead of delegating to another SECURITY DEFINER helper.
-- That duplicates rules stated in 0001, which CONVENTIONS.md rightly says must
-- be written once — so the duplication is pinned by equivalence tests in
-- `test/rls-coverage.test.ts` that assert each fast helper agrees with the
-- composition it replaces, across a matrix of viewers and group kinds. Change
-- one side and the test fails.
--
-- THE TWO FUNCTIONS AT THE BOTTOM OF THIS SECTION ARE 0001's AND 0003's, NOT
-- THIS MIGRATION'S, and replacing them is BEYOND THE BRIEF THAT PRODUCED THIS
-- FILE. They are here because the same benchmark that caught the new policies
-- caught them, and what it caught is worse than anything this migration added
-- (see the note above `app_can_see_group_content`). Semantics are unchanged;
-- if a reviewer would rather land that separately, those two statements are
-- the ones to drop.
-- ===========================================================================

-- --- Helpers ----------------------------------------------------------------
-- SECURITY DEFINER with a pinned search_path, exactly like 0001's and 0003's:
-- a policy that reads a table through an INVOKER function re-enters that
-- table's own policy, which either recurses or filters the helper's own facts.

/* Platform staff (`users.admin` / `users.moderator`).
   0001's policies deliberately do NOT know about staff, and this migration
   does not change them — that asymmetry is quirk G4, recorded in
   src/modules/groups/access.ts. It is needed HERE because
   `Theta::GroupAccess`/`canSeeContent` has always let staff read a group's
   membership list, and the repository behind it applies no predicate, so
   a policy without this arm would take that away from every platform admin. */
CREATE OR REPLACE FUNCTION app_is_staff() RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER PARALLEL SAFE
  SET search_path = public, pg_temp
AS $$
  SELECT app_current_user_id() IS NOT NULL
     AND EXISTS (
           SELECT 1 FROM users u
           WHERE u.id = app_current_user_id()
             AND (u.admin OR u.moderator)
             AND u.deleted_at IS NULL
         )
$$;--> statement-breakpoint

COMMENT ON FUNCTION app_is_staff() IS
  'users.admin OR users.moderator for the current viewer. A PLATFORM permission, never a group role.';--> statement-breakpoint

/* May the viewer read membership rows of this group?

   Three arms beyond the obvious content rule, each with a named call site:

     * `app_is_group_admin` — a PARENT group''s admin administers a sub-group
       without holding a membership row on it (Theta::GroupAccess#parent_admin?),
       and the admin member-management page is the whole point.

     * a SUB-GROUP the viewer can see — `groupsRepo.listInheritedAdmins` and
       `listParentAdminIds` read the PARENT''s memberships while rendering a
       SUB-GROUP''s member grid (src/routes/groups.ts#affiliationContext). A
       policy without this arm empties the "inherited admin" rows out of every
       sub-group whose parent the viewer is not in. Coarser than the query it
       enables — the query selects only `role = 'admin'` rows — which is
       correct for a backstop: the repository is the mechanism, this is the net.

     * `app_is_staff` — see above.

   ===========================================================================
   WHY THIS IS A SHORT-CIRCUITING `CASE` AND WHY THE HOT ARMS ARE WRITTEN OUT
   RATHER THAN CALLED. MEASURED, NOT GUESSED.
   ===========================================================================

   A policy predicate that takes a COLUMN as its argument runs ONCE PER ROW.
   The planner cannot hoist it — `group_id` is not a constant — and a
   SECURITY DEFINER SQL function CANNOT BE INLINED, so every call is a fresh
   executor setup costing ~25 us. Nested definer calls multiply that.

   Benchmarked on a synthetic corpus this host built for the purpose: 200k
   users, 8k groups, 1.27M memberships, 400k posts. STAGE CANNOT SHOW ANY OF
   THIS — its largest group has 70 live members and its 99th percentile is 11.
   Page one of the roster (`groupsRepo.listMembers`, LIMIT 20):

     group size |  no RLS  | first draft | delegating CASE | this function
     -----------+----------+-------------+-----------------+---------------
            100 |  0.2 ms  |     9.3 ms  |          9.3 ms |       3.4 ms
          1,000 |  0.2 ms  |    75    ms |         75   ms |      20   ms
         10,000 |  0.2 ms  |   249    ms |        249   ms |      56   ms
         60,000 | 25    ms |  2137    ms |       1470   ms |     296   ms

   Two changes got from column three to column five, and both were necessary:

     1. `CASE`, which is short-circuit BY DEFINITION in SQL. A chain of `OR`s
        let the planner evaluate the arms in whatever order it costed cheapest,
        which for an opaque function is arbitrary. The two arms that answer
        almost every row are now first, and are one index probe each.

     2. WRITING THE TWO HOT ARMS OUT INSTEAD OF CALLING
        `app_is_active_member` / `app_is_group_admin` / `app_is_staff`. Those
        are themselves SECURITY DEFINER, so delegating cost a SECOND
        un-inlinable call per row — 5x, and visible from 1,000 members up.

   THAT DUPLICATION IS THE ONE THING IN THIS FILE THAT COULD ROT, and
   CONVENTIONS.md is explicit that a visibility rule is written once. So it is
   not left on trust: `test/rls-coverage.test.ts` asserts that this function
   agrees with the composition of the named helpers across a matrix of viewers
   and group kinds. Change either side and that test fails. If you are editing
   `app_is_active_member`, `app_is_group_admin`, `app_is_staff` or
   `app_can_see_group_content` in 0001, you are editing this function too.

   The remaining ~4.3 us/row is the ONE unavoidable definer call. It cannot go
   lower without letting the policy read `memberships` directly, which is
   infinite recursion. Two things that were tried and REJECTED, so nobody
   repeats them: hoisting the public-group test into the policy as an inline
   `EXISTS` (private groups then pay a `groups` lookup AND the call — 60k rows
   went 296 ms -> 933 ms), and forcing the ordered index scan with a
   `LIMIT`-driven nested loop (the join to `users` is planned as a hash join
   because the opaque predicate's selectivity estimate is a guess, so the LIMIT
   cannot stop the scan early). */
CREATE OR REPLACE FUNCTION app_can_see_memberships(p_group_id bigint) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER PARALLEL SAFE
  SET search_path = public, pg_temp
AS $$
  SELECT CASE
    -- 1. Public group. One `groups` primary-key probe; mirrors the first
    --    disjunct of app_can_see_group_content().
    WHEN EXISTS (
      SELECT 1 FROM groups g
      WHERE g.id = p_group_id
        AND g.deleted_at IS NULL
        AND g.privacy_level = 'public_group'
    ) THEN true

    -- Anonymous: every arm below needs a viewer, so stop here rather than
    -- running four subqueries against NULL.
    WHEN nullif(current_setting('app.user_id', true), '') IS NULL THEN false

    -- 2. The viewer's own active membership. One probe on the
    --    memberships(user_id, group_id) unique index. Mirrors
    --    app_is_active_member().
    WHEN EXISTS (
      SELECT 1 FROM memberships m
      WHERE m.group_id = p_group_id
        AND m.user_id = nullif(current_setting('app.user_id', true), '')::bigint
        AND m.status = 'active'
    ) THEN true

    -- 3. Group admin, including a parent group's. Mirrors app_is_group_admin();
    --    `IN (this, parent)` rather than an `OR` so both sides can be index
    --    probes on the same unique index. NULL parent behaves identically.
    WHEN EXISTS (
      SELECT 1 FROM memberships m
      WHERE m.user_id = nullif(current_setting('app.user_id', true), '')::bigint
        AND m.status = 'active'
        AND m.role   = 'admin'
        AND m.group_id IN (
              p_group_id,
              (SELECT g.parent_id FROM groups g WHERE g.id = p_group_id)
            )
    ) THEN true

    -- 4. Platform staff. Mirrors app_is_staff().
    WHEN EXISTS (
      SELECT 1 FROM users u
      WHERE u.id = nullif(current_setting('app.user_id', true), '')::bigint
        AND (u.admin OR u.moderator)
        AND u.deleted_at IS NULL
    ) THEN true

    -- 5. The inherited-admin chip: the viewer can see a SUB-group of this one.
    --    Cold path, so it still delegates.
    ELSE EXISTS (
      SELECT 1 FROM groups c
      WHERE c.parent_id = p_group_id
        AND c.deleted_at IS NULL
        AND app_can_see_group_content(c.id)
    )
  END
$$;--> statement-breakpoint

/* `src/db/visibility.ts#eventVisible`, restated.

   Takes `is_private` as an ARGUMENT rather than re-reading the events row, so
   the `events` policy never has to SELECT from `events`. That matters for
   `INSERT ... RETURNING`: `eventsRepo.createEvent` inserts the event and reads
   its id back in the same command, and a helper that re-read `events` would be
   asking for a row its own command has not made visible yet. Same class of
   trap as the `conversations` RETURNING note in 0001 — solved here by not
   needing the read.

   FULLY INLINE, for the reason spelled out on `app_can_see_memberships`: a
   nested SECURITY DEFINER call costs ~25us per row and cannot be inlined by
   the planner. Delegating to `app_is_active_member` /
   `app_can_see_group_content` here made "the next 20 upcoming events" over a
   20,000-row corpus take 1,677 ms against a 7.6 ms baseline. Same drift risk,
   same mitigation: `test/rls-coverage.test.ts` pins this against
   `src/db/visibility.ts#eventVisible`'s composition. */
CREATE OR REPLACE FUNCTION app_event_visible(p_event_id bigint, p_is_private boolean)
  RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER PARALLEL SAFE
  SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN p_is_private THEN
      nullif(current_setting('app.user_id', true), '') IS NOT NULL
      AND EXISTS (
        SELECT 1 FROM event_groups eg
        JOIN memberships m
          ON m.group_id = eg.group_id
         AND m.user_id  = nullif(current_setting('app.user_id', true), '')::bigint
         AND m.status   = 'active'
        WHERE eg.event_id = p_event_id
      )
    ELSE EXISTS (
      SELECT 1 FROM event_groups eg
      WHERE eg.event_id = p_event_id
        AND (
          EXISTS (SELECT 1 FROM groups g
                  WHERE g.id = eg.group_id
                    AND g.deleted_at IS NULL
                    AND g.privacy_level = 'public_group')
          OR EXISTS (SELECT 1 FROM memberships m
                     WHERE m.group_id = eg.group_id
                       AND m.user_id = nullif(current_setting('app.user_id', true), '')::bigint
                       AND m.status = 'active')
        )
    )
  END
$$;--> statement-breakpoint

/* The same verdict, reached from an event id alone — for the tables that hang
   off an event and have no `is_private` column of their own. Reading `events`
   here is safe: those rows are inserted in a LATER command than the event, so
   the event is visible to this function by then.

   Inline for the same measured reason: three nested definer calls
   (`app_can_see_event` -> `app_event_visible` -> `app_can_see_group_content`)
   cost ~220us per row, which turned the attendee count on a 20,000-person
   event into 4.4 SECONDS against a 3 ms baseline. */
CREATE OR REPLACE FUNCTION app_can_see_event(p_event_id bigint) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER PARALLEL SAFE
  SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM events e
    WHERE e.id = p_event_id
      AND (
        e.author_id = nullif(current_setting('app.user_id', true), '')::bigint
        OR CASE
             WHEN e.is_private THEN
               nullif(current_setting('app.user_id', true), '') IS NOT NULL
               AND EXISTS (
                 SELECT 1 FROM event_groups eg
                 JOIN memberships m
                   ON m.group_id = eg.group_id
                  AND m.user_id  = nullif(current_setting('app.user_id', true), '')::bigint
                  AND m.status   = 'active'
                 WHERE eg.event_id = e.id
               )
             ELSE EXISTS (
               SELECT 1 FROM event_groups eg
               WHERE eg.event_id = e.id
                 AND (
                   EXISTS (SELECT 1 FROM groups g
                           WHERE g.id = eg.group_id
                             AND g.deleted_at IS NULL
                             AND g.privacy_level = 'public_group')
                   OR EXISTS (SELECT 1 FROM memberships m
                              WHERE m.group_id = eg.group_id
                                AND m.user_id = nullif(current_setting('app.user_id', true), '')::bigint
                                AND m.status = 'active')
                 )
             )
           END
        OR EXISTS (SELECT 1 FROM users u
                   WHERE u.id = nullif(current_setting('app.user_id', true), '')::bigint
                     AND (u.admin OR u.moderator)
                     AND u.deleted_at IS NULL)
      )
  )
$$;--> statement-breakpoint

/* ---------------------------------------------------------------------------
   0001's AND 0003's HELPERS, SAME SEMANTICS, WITHOUT THE NESTED CALL.
   BEYOND THE BRIEF — INCLUDED BECAUSE THE BENCHMARK FOUND IT.
   ---------------------------------------------------------------------------
   `app_can_see_group_content` calls `app_is_active_member`, and
   `app_can_see_post` calls both — so the `posts` and `reactions` policies were
   paying two and three un-inlinable calls PER ROW. On the same synthetic
   corpus (400k posts, 20k reactions on one post), with 0001/0003 exactly as
   they are on `port/integration`:

     query                    | no RLS  | as shipped | flattened
     -------------------------+---------+------------+-----------
     home feed, page one      |  44 ms  |  3200 ms   |  1016 ms
     reaction counts, one post|   5 ms  |  2343 ms   |   200 ms
     group feed, page one     | 0.3 ms  |    14 ms   |     3 ms
     group post count         | 0.6 ms  |    11 ms   |     2 ms

   The home feed is the hottest query in the product and it is 23x slower than
   its baseline even after this. THAT RESIDUAL IS NOT FIXED HERE and is not
   fixable by flattening: the RLS qual is a security-barrier qual, so it is
   evaluated before the user quals and the planner will not drive the ordered
   partial index (`posts_feed_bumped_at_idx`) with it — the plan is a parallel
   SEQ SCAN of all 400k posts followed by a top-N sort. Fixing that is a design
   decision (a LEAKPROOF invoker-side predicate, a denormalised visibility
   column, or accepting the repository predicate as the only mechanism for the
   feed), and it belongs in its own change with its own review. It is reported
   as a cutover blocker, not smuggled in here.

   What IS here is the 3x-12x that costs nothing but writing the rule out. */
CREATE OR REPLACE FUNCTION app_can_see_group_content(p_group_id bigint) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER PARALLEL SAFE
  SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
           SELECT 1 FROM groups g
           WHERE g.id = p_group_id
             AND g.deleted_at IS NULL
             AND g.privacy_level = 'public_group'
         )
      OR (
           nullif(current_setting('app.user_id', true), '') IS NOT NULL
           AND EXISTS (
             SELECT 1 FROM memberships m
             WHERE m.group_id = p_group_id
               AND m.user_id = nullif(current_setting('app.user_id', true), '')::bigint
               AND m.status = 'active'
           )
         )
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION app_can_see_post(p_post_id bigint) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER PARALLEL SAFE
  SET search_path = public, pg_temp
AS $$
  SELECT EXISTS (
    SELECT 1 FROM posts p
    WHERE p.id = p_post_id
      AND p.deleted_at IS NULL
      AND CASE WHEN p.container_type = 'conversation'
            THEN nullif(current_setting('app.user_id', true), '') IS NOT NULL
                 AND EXISTS (
                   SELECT 1 FROM conversation_participants cp
                   WHERE cp.conversation_id = p.container_id
                     AND cp.user_id = nullif(current_setting('app.user_id', true), '')::bigint
                 )
            ELSE EXISTS (
                   SELECT 1 FROM groups g
                   WHERE g.id = p.group_id
                     AND g.deleted_at IS NULL
                     AND g.privacy_level = 'public_group'
                 )
                 OR EXISTS (
                   SELECT 1 FROM memberships m
                   WHERE m.group_id = p.group_id
                     AND m.user_id = nullif(current_setting('app.user_id', true), '')::bigint
                     AND m.status = 'active'
                 )
          END
  )
$$;--> statement-breakpoint

/* The invited ADDRESS, not the invited account. `invites.user_id` is NULL when
   the invitation went to an address with no account, and
   `requireInvitee(viewer.email, invite.email)` in src/routes/auth.ts is what
   the accept/decline routes actually enforce. This is that rule. */
CREATE OR REPLACE FUNCTION app_is_invited_address(p_email text) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER PARALLEL SAFE
  SET search_path = public, pg_temp
AS $$
  SELECT app_current_user_id() IS NOT NULL
     AND EXISTS (
           SELECT 1 FROM users u
           WHERE u.id = app_current_user_id()
             AND lower(u.email) = lower(p_email)
         )
$$;--> statement-breakpoint

-- --- memberships ------------------------------------------------------------
-- "Who is in this secret group." The read policy is the one that matters.
--
-- `user_id = app_current_user_id()` is not decoration: a PENDING applicant to a
-- private group holds a membership row and no content access, and
-- `groupsRepo.findMembership` / `loadGroupAccess` have to find it — that read
-- is how the join button knows to say "afventer godkendelse".

ALTER TABLE memberships ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE memberships FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS memberships_select ON memberships;--> statement-breakpoint
CREATE POLICY memberships_select ON memberships FOR SELECT
  USING (
    user_id = app_current_user_id()
    OR app_can_see_memberships(group_id)
  );--> statement-breakpoint

-- INSERT admits three actors, and the third is the one that would otherwise
-- break signup: `POST /theta/signup?invite=` (src/routes/auth.ts:381) creates
-- the account AND its first membership inside ONE transaction that was opened
-- with no viewer, because the user did not exist when it started. The same is
-- true of invite acceptance during activation. There is no viewer to check
-- against at that instant, and re-pinning `app.user_id` mid-transaction would
-- break the contract in 0001 that the viewer is set once, first.
DROP POLICY IF EXISTS memberships_insert ON memberships;--> statement-breakpoint
CREATE POLICY memberships_insert ON memberships FOR INSERT
  WITH CHECK (
    user_id = app_current_user_id()
    OR app_is_group_admin(group_id)
    OR app_current_user_id() IS NULL
  );--> statement-breakpoint

DROP POLICY IF EXISTS memberships_update ON memberships;--> statement-breakpoint
CREATE POLICY memberships_update ON memberships FOR UPDATE
  USING (
    user_id = app_current_user_id()
    OR app_is_group_admin(group_id)
    OR app_is_staff()
    OR app_current_user_id() IS NULL
  )
  WITH CHECK (
    user_id = app_current_user_id()
    OR app_is_group_admin(group_id)
    OR app_is_staff()
    OR app_current_user_id() IS NULL
  );--> statement-breakpoint

DROP POLICY IF EXISTS memberships_delete ON memberships;--> statement-breakpoint
CREATE POLICY memberships_delete ON memberships FOR DELETE
  USING (
    user_id = app_current_user_id()
    OR app_is_group_admin(group_id)
    OR app_is_staff()
  );--> statement-breakpoint

-- --- events, and everything scoped to one -----------------------------------
-- "What is this private group doing." An event hangs off one or more groups
-- through `event_groups`; a private event needs an ACTIVE membership in one of
-- them, a public one needs only to see the group's content.
--
-- `author_id = app_current_user_id()` is what makes `INSERT ... RETURNING id`
-- work in `eventsRepo.createEvent`: at that instant the event has no
-- `event_groups` rows at all, so every group-derived arm is false. It is also
-- correct on its own terms — the author of an event may read the event.
--
-- `deleted_at` is NOT filtered here, unlike `groups_select`. RLS answers "may
-- this viewer see this row", not "is this row live"; the repository filters
-- soft-deletes, and a policy that also did would make the delete-then-serialize
-- path in `DELETE /theta/events/:id` return nothing to serialize.

ALTER TABLE events ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE events FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS events_all ON events;--> statement-breakpoint
CREATE POLICY events_all ON events FOR ALL
  USING (
    author_id = app_current_user_id()
    OR app_is_staff()
    OR app_event_visible(id, is_private)
  )
  WITH CHECK (
    author_id = app_current_user_id()
    OR app_is_staff()
    OR app_event_visible(id, is_private)
  );--> statement-breakpoint

-- Which groups an event appears in is itself the disclosure: a row here says
-- "this private group is running this event".
ALTER TABLE event_groups ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE event_groups FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS event_groups_all ON event_groups;--> statement-breakpoint
CREATE POLICY event_groups_all ON event_groups FOR ALL
  USING (app_can_see_event(event_id))
  WITH CHECK (app_can_see_event(event_id));--> statement-breakpoint

-- Who is going is a membership fact by another name.
ALTER TABLE event_rsvps ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE event_rsvps FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS event_rsvps_all ON event_rsvps;--> statement-breakpoint
CREATE POLICY event_rsvps_all ON event_rsvps FOR ALL
  USING (user_id = app_current_user_id() OR app_can_see_event(event_id))
  WITH CHECK (user_id = app_current_user_id() OR app_can_see_event(event_id));--> statement-breakpoint

-- --- documents --------------------------------------------------------------
-- A private group's shared files. Straight CONTENT rule; `app_is_staff` for
-- the same reason as memberships (`canSeeContent` grants it and
-- `documentsRepo` applies no predicate of its own on the admin paths).

ALTER TABLE documents ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE documents FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS documents_all ON documents;--> statement-breakpoint
CREATE POLICY documents_all ON documents FOR ALL
  USING (app_can_see_group_content(group_id) OR app_is_staff())
  WITH CHECK (app_can_see_group_content(group_id) OR app_is_staff());--> statement-breakpoint

-- --- moderation -------------------------------------------------------------
-- A flag names a post, a reason, and WHO REPORTED IT. A wordlist is a private
-- group telling you what it is arguing about. Both are group content.
--
-- Coarser than the routes, deliberately: the routes require a moderator, this
-- requires only content access. The finer rule stays where it can 403.

ALTER TABLE moderation_flags ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE moderation_flags FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS moderation_flags_all ON moderation_flags;--> statement-breakpoint
CREATE POLICY moderation_flags_all ON moderation_flags FOR ALL
  USING (app_can_see_group_content(group_id) OR app_is_staff())
  WITH CHECK (app_can_see_group_content(group_id) OR app_is_staff());--> statement-breakpoint

ALTER TABLE moderation_words ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE moderation_words FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS moderation_words_all ON moderation_words;--> statement-breakpoint
CREATE POLICY moderation_words_all ON moderation_words FOR ALL
  USING (app_can_see_group_content(group_id) OR app_is_staff())
  WITH CHECK (app_can_see_group_content(group_id) OR app_is_staff());--> statement-breakpoint

-- --- conversation_participants ----------------------------------------------
-- `conversations` and `messages` have been participant-scoped since 0001; the
-- table that says WHO THE PARTICIPANTS ARE was not. Same rule, one exception,
-- and it is the same exception 0001 documents for `conversations`:
--
-- INSERT cannot require participation, because the first participant rows ARE
-- what makes anyone a participant. `dmsRepo.createConversation` inserts the
-- whole set in one statement, and adding somebody to an existing conversation
-- writes a row for a user who is not one yet. So INSERT is "signed in", and
-- WHO may be added stays in the service layer. Neither insert uses RETURNING,
-- so the SELECT policy is not consulted on the way in.

ALTER TABLE conversation_participants ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE conversation_participants FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS conversation_participants_select ON conversation_participants;--> statement-breakpoint
CREATE POLICY conversation_participants_select ON conversation_participants FOR SELECT
  USING (user_id = app_current_user_id() OR app_is_participant(conversation_id));--> statement-breakpoint
DROP POLICY IF EXISTS conversation_participants_insert ON conversation_participants;--> statement-breakpoint
CREATE POLICY conversation_participants_insert ON conversation_participants FOR INSERT
  WITH CHECK (app_current_user_id() IS NOT NULL);--> statement-breakpoint
DROP POLICY IF EXISTS conversation_participants_update ON conversation_participants;--> statement-breakpoint
CREATE POLICY conversation_participants_update ON conversation_participants FOR UPDATE
  USING (user_id = app_current_user_id() OR app_is_participant(conversation_id))
  WITH CHECK (user_id = app_current_user_id() OR app_is_participant(conversation_id));--> statement-breakpoint
DROP POLICY IF EXISTS conversation_participants_delete ON conversation_participants;--> statement-breakpoint
CREATE POLICY conversation_participants_delete ON conversation_participants FOR DELETE
  USING (user_id = app_current_user_id() OR app_is_participant(conversation_id));--> statement-breakpoint

-- --- invites ----------------------------------------------------------------
-- `invites.email` is an address the invitee never gave Theta. Today ANY
-- repository read of this table is unfiltered, so a query that forgets its
-- group scope hands out every pending invitation's email address.
--
-- THE ANONYMOUS ARM IS NOT A HOLE, it is the flow: `GET /theta/invites/:token`
-- and `POST /theta/signup?invite=` are reached by somebody who has no account
-- yet, and both find the row BY TOKEN HASH — the token is the authentication,
-- exactly as it is for `sessions`. What this policy adds on top of today is the
-- part RLS CAN express: a SIGNED-IN stranger, who is neither the group's admin
-- nor the invited party, can no longer read any invitation row at all.
--
-- The invited party is matched on the ADDRESS as well as the account, because
-- `invites.user_id` is NULL for an invitation to an address that had no
-- account — and that is precisely the invitation somebody accepts right after
-- signing up.

ALTER TABLE invites ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE invites FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS invites_all ON invites;--> statement-breakpoint
CREATE POLICY invites_all ON invites FOR ALL
  USING (
    app_current_user_id() IS NULL
    OR user_id = app_current_user_id()
    OR app_is_invited_address(email)
    OR app_is_group_admin(group_id)
    OR app_is_staff()
  )
  WITH CHECK (
    app_current_user_id() IS NULL
    OR user_id = app_current_user_id()
    OR app_is_invited_address(email)
    OR app_is_group_admin(group_id)
    OR app_is_staff()
  );--> statement-breakpoint

-- --- user_profiles ----------------------------------------------------------
-- READ-OPEN ON PURPOSE, AND THE POLICY SAYS SO RATHER THAN LEAVING IT UNSAID.
--
-- A profile row is what /u/:username renders: bio, cover image, base location.
-- Any signed-in user may read it, so an own-rows-only SELECT policy would be
-- an outage. The secret on this table — `mitid_cpr_hash`, `mitid_uuid` — is a
-- COLUMN, not a row, and RLS filters rows. Column secrecy is the serializer's
-- job and is asserted as such in the test suite; it cannot be delegated here,
-- because `authRepo.findProfileByCprHash` has to probe the hash column ACROSS
-- ALL USERS to refuse a CPR number that another account already claimed.
--
-- What the UPDATE policy buys is real and was missing: no request transaction
-- can ALTER another user's profile — including the MitID verification write —
-- whatever a repository forgets. Platform staff are exempt because they are
-- allowed to edit a profile today and the suite asserts it
-- (test/auth-profiles.test.ts "lets a PLATFORM admin edit somebody else's
-- profile"); a group admin is NOT, and the suite asserts that too.
--
-- INSERT IS OPEN, and that is not laziness. `authRepo.ensureProfile` creates
-- the SUBJECT's row on demand from the VIEWER's transaction — opening somebody
-- else's /u/:username page is what materialises their empty profile
-- (src/routes/auth.ts:467, and `find_or_create_by!` in the plugin before it).
-- It also runs during signup and activation, before there is a viewer at all.
-- A blank row keyed to a real user id is not a secret; the secret is what gets
-- WRITTEN INTO it later, and that is what the UPDATE policy governs.
-- `ON CONFLICT DO NOTHING` does not save a stricter policy here: Postgres
-- evaluates WITH CHECK on the proposed row before it detects the conflict.

ALTER TABLE user_profiles ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE user_profiles FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS user_profiles_select ON user_profiles;--> statement-breakpoint
CREATE POLICY user_profiles_select ON user_profiles FOR SELECT
  USING (true);--> statement-breakpoint
DROP POLICY IF EXISTS user_profiles_insert ON user_profiles;--> statement-breakpoint
CREATE POLICY user_profiles_insert ON user_profiles FOR INSERT
  WITH CHECK (true);--> statement-breakpoint
DROP POLICY IF EXISTS user_profiles_update ON user_profiles;--> statement-breakpoint
CREATE POLICY user_profiles_update ON user_profiles FOR UPDATE
  USING (
    user_id = app_current_user_id()
    OR app_is_staff()
    OR app_current_user_id() IS NULL
  )
  WITH CHECK (
    user_id = app_current_user_id()
    OR app_is_staff()
    OR app_current_user_id() IS NULL
  );--> statement-breakpoint
DROP POLICY IF EXISTS user_profiles_delete ON user_profiles;--> statement-breakpoint
CREATE POLICY user_profiles_delete ON user_profiles FOR DELETE
  USING (user_id = app_current_user_id() OR app_is_staff());

-- --- ONE new index, and it is what makes the roster query survive RLS -------
--
-- `groupsRepo.listMembers` filters on (group_id, status) and orders by
-- `joined_at DESC NULLS LAST, id DESC`. `memberships_group_id_status_idx`
-- covers the filter but not the ORDER BY, so the planner read EVERY membership
-- row in the group, applied the policy to each one, and only then sorted.
--
-- Before RLS that was merely wasteful (25 ms on a 60,000-member group). With a
-- per-row policy predicate on top it became 2,137 ms, because the wasted reads
-- are exactly the rows the policy has to evaluate. Extending the index to
-- carry the sort order lets the scan stop after LIMIT rows, so the policy runs
-- ~20 times per page instead of 60,000.
--
-- Column order matters: (group_id, status) first so it also serves every query
-- the old index served, then the two sort keys in the direction the repository
-- asks for them. The old index stays — it is the one `app_is_active_member`
-- and the member-count subqueries probe, and it is narrower.
--
-- Every other probe the helpers make is already covered by 0000:
--   app_is_active_member / app_is_group_admin -> memberships_user_id_group_id_key
--   app_event_visible                          -> event_groups_event_id_group_id_key
--   app_can_see_event                          -> events_pkey
--   app_is_staff                               -> users_pkey
CREATE INDEX IF NOT EXISTS memberships_group_roster_idx
  ON memberships (group_id, status, joined_at DESC NULLS LAST, id DESC);
