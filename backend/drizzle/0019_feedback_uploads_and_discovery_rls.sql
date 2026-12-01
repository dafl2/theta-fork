-- ===========================================================================
-- DISCOVERY — the two tables with no row-level security, and DS5
-- ===========================================================================
--
-- Hand-written, and every statement is idempotent: re-running this file on a
-- database that already carries it must be a no-op, because that is the only
-- way a hand-written migration can be re-applied safely after a partial run.
--
-- THREE THINGS, and the first two are the same defect twice.
--
--   1. `broadcasts` AND `feedbacks` CARRY NO POLICY AT ALL. A grep of
--      drizzle/*.sql finds `posts_broadcast_insert` — which governs the
--      fan-out's writes INTO `posts` — and nothing on either table itself.
--      Every other read in this service has the database as a backstop under
--      a forgotten application check; these two have the handler's
--      `canAdminister` / `isPlatformAdmin` call and nothing else.
--      `src/data/discovery.ts` says so in a comment, which is not a backstop.
--
--      THE WRITE policies below are deliberately the SAME predicate the
--      routes enforce, not a wider one: `app_is_group_admin(parent_group_id)`
--      is exactly what `posts_broadcast_insert` already demands of the
--      fan-out, so a principal who can create a broadcast can also drive it to
--      `completed` and a principal who cannot do neither. NOTE WHAT IS ABSENT:
--      there is no `app_is_staff()` arm. A site MODERATOR is staff, is not a
--      group admin, and would have every one of their fan-out inserts refused
--      by `posts_broadcast_insert` — a broadcast row that never produces a
--      post and a progress bar that sticks at 0 forever. The route asks the
--      same question this policy asks (`canBroadcast` in
--      src/modules/discovery/capabilities.ts), so the two cannot disagree.
--
--      THE READ policy is WIDER than the routes that read this table, and the
--      long note above `broadcasts_read` says exactly why: an existing read —
--      the "Fra <overgruppe>" badge on every mass post — joins `broadcasts`
--      from a viewer who is a member of a SUB-group and an admin of nothing.
--      A first pass shipped the narrow predicate on both arms and would have
--      emptied that badge for everyone but the parent's admins. Before
--      NARROWING a table under RLS, grep for the joins: `git grep -n
--      'join(broadcasts'`.
--
--      THE STATUS TRANSITION RUNS UNDER THE UPDATE POLICY. `runBroadcastFanout`
--      (modules/discovery/broadcast-job.ts) opens its transactions as the
--      AUTHOR, not with a bypass connection, so `broadcasts_update` is what
--      lets it write `processing` / `completed` / `failed`. If the author is
--      DEMOTED out of the parent group between the 202 and the job, the UPDATE
--      matches no row, raises nothing, and the broadcast stays `pending`
--      forever — the same visible-and-recoverable failure the route documents
--      for a crash between the commit and the dispatch, and the reason the
--      UPDATE arm is not narrowed further to `author_id = app_current_user_id()`.
--
--   2. `feedbacks` is admin-only data, like `users`. The SELECT policy admits
--      the platform admin AND THE AUTHOR OF THE ROW — the second arm is not
--      generosity, it is what makes `INSERT ... RETURNING id` legal for the
--      person submitting the widget: under RLS a RETURNING clause must also
--      satisfy the SELECT policy. (The same trap `insertBroadcastPost`
--      documents from the other side, where the answer was to drop the
--      RETURNING.) No route reads another person's feedback below admin.
--
--   3. DS5: A FEEDBACK ATTACHMENT IS NOW A REFERENCE, NOT A STRING.
--      `voice_url` and `image_urls` are bare text the client assembled from an
--      upload response. Nothing connects the file to the record, so
--      `uploadsRepo.isReferenced` — which does not name this table — reports
--      "unreferenced" for a screenshot the triage screen is displaying, and an
--      orphan reaper deletes it. The fix is a real reference with NO
--      `ON DELETE` clause: `NO ACTION` makes deleting a referenced upload fail
--      loudly instead of nulling a submission out from under an admin.
--
--      Images get a JOIN TABLE rather than a `bigint[]`, because an array
--      cannot carry a foreign key and would be the same unenforced reference
--      written in a different notation.
--
--      The two legacy TEXT columns are NOT dropped here. `src/routes/
--      admin-feedback.ts` renders them behind a live screen until §4.1 Step 4
--      deletes `/theta/*`, so `POST /api/v1/feedback` writes both. Step 4
--      drops them.

-- ------------------------------------------------------- 3a. the reference
ALTER TABLE feedbacks
  ADD COLUMN IF NOT EXISTS voice_upload_id bigint;--> statement-breakpoint

DO $$
BEGIN
  ALTER TABLE feedbacks
    ADD CONSTRAINT feedbacks_voice_upload_id_uploads_id_fk
    FOREIGN KEY (voice_upload_id) REFERENCES uploads(id);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;--> statement-breakpoint

CREATE INDEX IF NOT EXISTS feedbacks_voice_upload_id_idx
  ON feedbacks (voice_upload_id)
  WHERE voice_upload_id IS NOT NULL;--> statement-breakpoint

-- ------------------------------------------------------ 3b. the join table
CREATE TABLE IF NOT EXISTS feedback_uploads (
  feedback_id bigint NOT NULL REFERENCES feedbacks(id) ON DELETE CASCADE,
  upload_id   bigint NOT NULL REFERENCES uploads(id),
  position    integer NOT NULL DEFAULT 0,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (feedback_id, upload_id)
);--> statement-breakpoint

CREATE INDEX IF NOT EXISTS feedback_uploads_feedback_id_position_idx
  ON feedback_uploads (feedback_id, position);--> statement-breakpoint

-- ---------------------------------------------------- 1. broadcasts policy
ALTER TABLE broadcasts ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE broadcasts FORCE ROW LEVEL SECURITY;--> statement-breakpoint

-- THE READ HAS TWO ARMS, AND THE SECOND ONE IS NOT GENEROSITY.
--
-- `app_is_group_admin(parent_group_id)` alone is NARROWER THAN A READ THAT
-- ALREADY EXISTS, and switching RLS on with only that arm would have broken it
-- silently. EVERY POST READ JOINS THIS TABLE: `src/data/content.ts` (the feed
-- assembly at :1603 and the by-id read at :2590) does
--
--     .leftJoin(broadcasts,   eq(broadcasts.id, posts.broadcastId))
--     .leftJoin(parentGroups, eq(parentGroups.id, broadcasts.parentGroupId))
--
-- to build the "Fra <overgruppe>" badge on a mass post
-- (`modules/content/serialize-v1.ts` -> `post.broadcast.parent`,
-- `next-app/components/PostCard.tsx`). An ordinary member of the SUB-group is
-- not an admin of the PARENT, so under the one-arm policy the `broadcasts` row
-- is filtered out of their LEFT JOIN, `broadcast.parent` comes back `null`, and
-- the attribution on a post they can plainly read disappears — no error, no
-- log line, and no test to catch it, because the badge had no policy to fail
-- under before this file. A policy is a BACKSTOP under the application check;
-- one that is narrower than a shipped read is not a backstop, it is a
-- regression with a security-shaped justification.
--
-- So the second arm restates the visibility of the thing the join is FOR: you
-- may read a broadcast row if you can read a post it produced. `posts` is
-- itself under RLS (`posts_all`, drizzle/0011), so the subquery is already
-- filtered to posts this viewer may see; `app_can_see_group_content` is
-- repeated INSIDE it anyway, because a policy that is only correct while
-- another table's policy holds is a policy nobody can read on its own.
--
-- WHAT THE SECOND ARM EXPOSES, STATED RATHER THAN GLOSSED. To a member of a
-- targeted sub-group it makes the whole ROW selectable, not just
-- `parent_group_id`: `title` and `body_raw` (which are the produced post's own
-- title and body — they already read them), `status` and `target_count` and
-- `filters` (which are new to them: "this went to N sub-groups"). No route
-- selects those columns for such a reader — `broadcastColumns` in
-- src/data/discovery.ts is reached only through `GET /groups/{ref}/broadcasts`
-- and `.../{id}`, both of which answer 404 unless `canBroadcast` (an admin of
-- the parent), and the legacy `/theta/groups/:id/broadcasts*` asserts
-- `isGroupAdmin` first. The exposure is therefore the audit of a fan-out to
-- the people it was fanned out to, and the alternative — leaving the badge
-- broken, or teaching `content.ts` to read the parent id through a SECURITY
-- DEFINER function — is either a shipped regression or a second copy of the
-- rule in another file.
--
-- `posts_broadcast_id_group_id_key` (drizzle/0000: UNIQUE (broadcast_id,
-- group_id) WHERE broadcast_id IS NOT NULL) is the index this subquery probes,
-- so the arm costs one index lookup on the rows the join already resolved.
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

DROP POLICY IF EXISTS broadcasts_insert ON broadcasts;--> statement-breakpoint
CREATE POLICY broadcasts_insert ON broadcasts FOR INSERT
  WITH CHECK (
    app_is_group_admin(parent_group_id)
    AND author_id = app_current_user_id()
  );--> statement-breakpoint

-- The fan-out job runs as the AUTHOR (see modules/discovery/broadcast-job.ts)
-- and owns the whole status transition, so the UPDATE arm has to admit the
-- same principal the INSERT did — and nobody else. There is no DELETE policy:
-- a broadcast is a record of something that was sent, and nothing deletes one.
DROP POLICY IF EXISTS broadcasts_update ON broadcasts;--> statement-breakpoint
CREATE POLICY broadcasts_update ON broadcasts FOR UPDATE
  USING (app_is_group_admin(parent_group_id))
  WITH CHECK (app_is_group_admin(parent_group_id));--> statement-breakpoint

-- ----------------------------------------------------- 2. feedbacks policy
ALTER TABLE feedbacks ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE feedbacks FORCE ROW LEVEL SECURITY;--> statement-breakpoint

DROP POLICY IF EXISTS feedbacks_read ON feedbacks;--> statement-breakpoint
CREATE POLICY feedbacks_read ON feedbacks FOR SELECT
  USING (app_is_platform_admin() OR user_id = app_current_user_id());--> statement-breakpoint

DROP POLICY IF EXISTS feedbacks_insert ON feedbacks;--> statement-breakpoint
CREATE POLICY feedbacks_insert ON feedbacks FOR INSERT
  WITH CHECK (user_id = app_current_user_id());--> statement-breakpoint

-- Triage. `app_is_platform_admin()` is `users.admin` ONLY — never `moderator`
-- — which is the same narrowing ruling O-20 applies to `GET /admin/stats`.
DROP POLICY IF EXISTS feedbacks_update ON feedbacks;--> statement-breakpoint
CREATE POLICY feedbacks_update ON feedbacks FOR UPDATE
  USING (app_is_platform_admin())
  WITH CHECK (app_is_platform_admin());--> statement-breakpoint

ALTER TABLE feedback_uploads ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE feedback_uploads FORCE ROW LEVEL SECURITY;--> statement-breakpoint

-- An attachment is exactly as readable as the submission it hangs off, and is
-- written by the same statement that writes the submission.
DROP POLICY IF EXISTS feedback_uploads_read ON feedback_uploads;--> statement-breakpoint
CREATE POLICY feedback_uploads_read ON feedback_uploads FOR SELECT
  USING (EXISTS (SELECT 1 FROM feedbacks f WHERE f.id = feedback_id));--> statement-breakpoint

DROP POLICY IF EXISTS feedback_uploads_insert ON feedback_uploads;--> statement-breakpoint
CREATE POLICY feedback_uploads_insert ON feedback_uploads FOR INSERT
  WITH CHECK (EXISTS (SELECT 1 FROM feedbacks f WHERE f.id = feedback_id));--> statement-breakpoint

GRANT SELECT, INSERT, UPDATE, DELETE ON feedback_uploads TO theta_app;--> statement-breakpoint

-- --------------------------------- 4. `app_admin_stat_top_posts` gains an id
-- `GET /admin/stats` publishes each top post's group as a `GroupSummary`,
-- which is `{id, slug, name}` — the one group stanza in the contract. The
-- function returned the slug and the name and NOT the id, so the route would
-- have had to either invent a second, thinner group shape for this one list or
-- run a lookup per row to recover an id the query already had in its hand.
--
-- `CREATE OR REPLACE` cannot change a function's return type, so it is dropped
-- and recreated. The body is unchanged apart from the added column;
-- `SELECT * FROM app_admin_stat_top_posts(...)` in the legacy route maps its
-- columns by NAME and is unaffected by a new one.
DROP FUNCTION IF EXISTS app_admin_stat_top_posts(integer, integer);--> statement-breakpoint

CREATE FUNCTION app_admin_stat_top_posts(p_days integer, p_limit integer)
  RETURNS TABLE (
    id bigint,
    excerpt text,
    group_id bigint,
    group_slug text,
    group_name text,
    comment_count bigint,
    reaction_count bigint
  )
  LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $fn$
BEGIN
  PERFORM app_assert_platform_admin();

  RETURN QUERY
  SELECT p.id,
         left(regexp_replace(p.body_raw, '\s+', ' ', 'g'), 80),
         g.id,
         g.slug,
         g.name,
         c.comments,
         r.reactions
    FROM posts p
    JOIN groups g ON g.id = p.group_id AND g.deleted_at IS NULL
    CROSS JOIN LATERAL (
      SELECT count(*)::bigint AS comments FROM posts child
       WHERE child.parent_id = p.id AND child.deleted_at IS NULL
    ) c
    CROSS JOIN LATERAL (
      SELECT count(*)::bigint AS reactions FROM reactions rr WHERE rr.post_id = p.id
    ) r
   WHERE p.deleted_at IS NULL
     AND p.parent_id IS NULL
     AND p.created_at >= now() - make_interval(days => p_days)
   ORDER BY (c.comments + r.reactions) DESC, p.id DESC
   LIMIT p_limit;
END
$fn$;--> statement-breakpoint

GRANT EXECUTE ON FUNCTION app_admin_stat_top_posts(integer, integer) TO theta_app;
