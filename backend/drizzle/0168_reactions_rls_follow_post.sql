-- ===========================================================================
-- REACTIONS RLS FOLLOWS THE POST, BY REFERENCE — OSO-1676 (B)
--
-- `reactions_public_select` called `app_is_public_post(post_id)` and
-- `reactions_all` called `app_can_see_post(post_id)` ON EVERY REACTION ROW,
-- public arm first. Each is SECURITY DEFINER and looks the post up again, and
-- `app_can_see_post` then calls `app_can_see_group_content`. A feed page's
-- `reactionCountsFor` reads every reaction on 20 posts and their preview
-- comments — hundreds of rows, each paying both chains before the GROUP BY.
-- The home feed's state query runs the same filter over every reaction in
-- the viewer's groups (seconds, locally, at load-test scale).
--
-- Now each policy is an EXISTS on the reaction's post: a primary-key probe
-- on `posts`, which runs under `posts`' own policies — and `posts_all`
-- compares against 0167's once-per-statement sets. The per-row work is one
-- index lookup, the same order as reading the reaction itself.
--
-- WHY NOT COPY THE POST'S COLUMNS ONTO REACTIONS (the issue's option 1) OR
-- PRE-AGGREGATE (option 2). Both remove the probe, and both buy it with
-- state that must be kept in step with `posts` by triggers: a reaction's
-- visibility depends on the post's group, container AND `deleted_at`, so a
-- copy needs a sync trigger on every post move, event attach and soft
-- delete, plus a backfill; an aggregate needs a counter row whose
-- `min(created_at)` and `max(custom_emoji_url)` cannot be maintained
-- incrementally on delete without a recount that races, and it still needs a
-- per-row policy of its own. Following the post by reference has nothing to
-- keep in step and measured inside the budget (see the PR). It is also the
-- shape `post_attachments_all` has had since 0001.
--
-- THE SAME ANSWER, ARM FOR ARM:
--
--   reactions_all          app_can_see_post(post_id)
--     = the post exists, is not deleted, and its group/event content is
--       visible — spelled out below with 0167's sets. The subquery is ALSO
--       under `posts`' SELECT policies, which admit a superset of exactly
--       that (posts_all OR the public arm), so the conjunction is the
--       explicit condition. The public arm must NOT reach this policy: it
--       is FOR ALL, and 0081 is explicit that a public post widens reads,
--       never writes. That is why the condition is spelled out rather than
--       left to `posts`' policies.
--
--   reactions_public_select   app_is_public_post(post_id)
--     = the post exists, is public and `app_is_public_post` says so. Under
--       `posts`' policies that post is admitted by `posts_public_select`
--       (the same two tests), so wrapping it changes nothing but the order:
--       `p.is_public` now short-circuits the function for every non-public
--       post, where before the function ran first on every reaction.
--
-- `test/rls-viewer-sets.test.ts` checks both, reads and deletes, over a
-- viewer × reaction matrix.
--
-- `OFFSET 0` KEEPS THE PROBE A PROBE. Without it the planner may turn a
-- correlated EXISTS into a hashed `post_id = ANY (SELECT p.id FROM posts …)`
-- when it expects many reactions — a scan of every visible post in the
-- database, built per statement. Measured: on 220 posts' reactions it chose
-- exactly that and took 18 ms, at a cost that grows with `posts`, not with the
-- page. An OFFSET makes the subquery ineligible for that rewrite (and for
-- pull-up), so it stays an index probe per reaction row.
--
-- WITH CHECK stays on `app_can_see_post`: an insert checks one row.
--
-- EXPAND-ONLY: two policy bodies with the same answers.
-- ===========================================================================

ALTER POLICY reactions_all ON reactions USING (
  EXISTS (
    SELECT 1 FROM posts p
     WHERE p.id = reactions.post_id
       AND p.deleted_at IS NULL
       AND CASE WHEN p.container_type = 'event'
             THEN p.container_id IN (SELECT app_viewer_event_ids())
             ELSE p.group_id IN (SELECT app_viewer_content_group_ids())
           END
    OFFSET 0
  )
);--> statement-breakpoint

ALTER POLICY reactions_public_select ON reactions USING (
  EXISTS (
    SELECT 1 FROM posts p
     WHERE p.id = reactions.post_id
       AND p.is_public
       AND app_is_public_post(p.id)
    OFFSET 0
  )
);
