-- ===========================================================================
-- ONE MEMBER COUNT, AND IT IS THE PEOPLE IN THE GROUP — OSO-401
-- ===========================================================================
--
-- `groups.fb_member_count` is the size the Facebook group had when it was
-- imported. Four different surfaces reconciled it with live membership by
-- three different rules (quirk Q12):
--
--   the group label / ?sort=largest   GREATEST(live, fb)
--   app_group_stat_totals             coalesce(fb, live)     <- fb WINS outright
--   app_group_stat_sub_groups         coalesce(fb, live)     <- ditto
--   the monthly snapshot job          GREATEST(live, fb)
--
-- So a group read "208 medlemmer" over a roster of 13 real people, and the
-- stats page could disagree with the label above it. The product owner's
-- ruling is the honest number: member count means rows in `memberships` with
-- `status = 'active'`, everywhere, with no second source to reconcile.
--
-- The two `coalesce(fb, live)` readers are in here because they are SQL. The
-- other two are TypeScript and moved in the same commit
-- (src/modules/groups/serialize.ts, src/data/groups.ts, src/data/notifications.ts).
--
-- THE COLUMN STAYS. Nothing reads it after this migration, but dropping it is
-- irreversible and the imported figure is a fact somebody may yet want to show
-- as what it is ("208 i Facebook-gruppen") rather than as Theta's own count.
-- The `group_stat_snapshots` history is untouched too — see below.
--
-- Both functions are otherwise byte-for-byte drizzle/0005: same signature,
-- same SECURITY DEFINER, same pinned search_path, same `app_assert_group_admin`
-- as the first statement.
--
-- THE SNAPSHOT HISTORY IS LEFT ALONE ------------------------------------------
--
-- Nothing in `group_stat_snapshots` is deleted or relabelled here. That is the
-- product owner's ruling, not an omission, and the rows it leaves behind are
-- known to be unreliable:
--
--   * the `source = 'import'` rows are the genuine historical Facebook series,
--     labelled as what they are;
--   * every `source = 'live'` row written BEFORE this deploy came out of the
--     same `GREATEST(live, fb_member_count)` the commit above removed, so for
--     an imported group it records the import rather than the membership it
--     claims to. The true historical live counts are unrecoverable; the honest
--     live series starts at the first snapshot after this deploy.
--
-- An earlier draft deleted the `live` rows where `members = fb_member_count`.
-- It was dropped because it could not do what it was for:
--
--   * The predicate cannot tell the two readings of such a row apart. It is
--     equally true when `GREATEST` returned the import and when the live count
--     genuinely EQUALLED the import — so a group where 50 people really did
--     join a group with `fb_member_count = 50` would lose every datapoint it
--     has, irrecoverably.
--   * It would not have removed the plateau it was justified by anyway. It
--     deletes `live` rows while KEEPING `import` rows, and
--     `app_group_stat_members` (drizzle/0005) sums every source per
--     `captured_on` with no source filter and no date window, under a single
--     unlabelled `<Line>` in
--     next-app/app/grupper/[slug]/admin/statistik/page.tsx. The imported
--     figures are still what the chart draws afterwards.
--
-- That the chart cannot distinguish an imported figure from a live one is a
-- real problem, but it is a separate one and it wants its own issue: it is a
-- question of what the member chart should SHOW (two labelled series? a live
-- series only?), and no amount of deleting rows underneath it answers that.

-- KNOWN-OPEN, AND NAMED HERE BECAUSE THIS MIGRATION IS WHERE "ONE NUMBER ON
-- EVERY SURFACE" IS CLAIMED: a PARENT group's label and its stats header still
-- count different sets. The label is `app_group_member_count(parent.id)` —
-- memberships on the parent row — while `app_group_stat_scope` replaces a
-- parent with its CHILDREN, so the header excludes the parent's own members
-- and counts anyone in two sub-groups twice. That is the stats surface's
-- deliberate §1.9 "administrative" scope rather than the fb_member_count
-- reconciliation this migration removes, and changing it is a product question
-- about what a parent group's statistics MEAN — not something to decide inside
-- a bug fix. Filed as its own issue rather than fixed here.

CREATE OR REPLACE FUNCTION app_group_stat_totals(p_group_id bigint)
  RETURNS TABLE (
    is_parent boolean,
    group_count integer,
    current_members bigint,
    active_members bigint,
    post_count bigint,
    comment_count bigint
  )
  LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
DECLARE
  ids bigint[];
BEGIN
  PERFORM app_assert_group_admin(p_group_id);
  ids := app_group_stat_scope(p_group_id);

  RETURN QUERY
  SELECT
    NOT (ids = ARRAY[p_group_id]),
    coalesce(array_length(ids, 1), 0),
    (SELECT count(*)::bigint FROM memberships m
      WHERE m.group_id = ANY (ids) AND m.status = 'active'),
    (SELECT count(DISTINCT p.author_id)::bigint FROM posts p
       WHERE p.group_id = ANY (ids)
         AND p.deleted_at IS NULL
         AND p.created_at >= now() - interval '30 days'),
    (SELECT count(*)::bigint FROM posts p
       WHERE p.group_id = ANY (ids) AND p.deleted_at IS NULL AND p.parent_id IS NULL),
    (SELECT count(*)::bigint FROM posts p
       WHERE p.group_id = ANY (ids) AND p.deleted_at IS NULL AND p.parent_id IS NOT NULL);
END
$$;--> statement-breakpoint

CREATE OR REPLACE FUNCTION app_group_stat_sub_groups(p_group_id bigint)
  RETURNS TABLE (
    group_id bigint,
    name text,
    slug text,
    members bigint,
    post_count bigint
  )
  LANGUAGE plpgsql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
DECLARE
  ids bigint[];
BEGIN
  PERFORM app_assert_group_admin(p_group_id);
  ids := app_group_stat_scope(p_group_id);

  RETURN QUERY
  SELECT g.id, g.name, g.slug,
         (SELECT count(*)::bigint FROM memberships m
           WHERE m.group_id = g.id AND m.status = 'active'),
         (SELECT count(*)::bigint FROM posts p
           WHERE p.group_id = g.id AND p.deleted_at IS NULL AND p.parent_id IS NULL)
    FROM groups g
   WHERE g.id = ANY (ids)
   ORDER BY 4 DESC, g.id;
END
$$;
