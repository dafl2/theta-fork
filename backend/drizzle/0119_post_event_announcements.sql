-- ===========================================================================
-- AN EVENT'S CARD IN THE FEED IS A POST THAT POINTS AT IT (OSO-1209)
-- ===========================================================================
--
-- Creating an event writes one top-level post into each group it is shared
-- in (where that group's readers may all see the event), carrying
-- `event_id`. The feed draws that post as the event's card, with Deltager /
-- Interesseret; an app that predates the card shows it as an ordinary post
-- with the event's name, time and a link. `app_sync_event_cards` below is the
-- only writer.
--
-- ON DELETE CASCADE: events are soft-deleted, which soft-deletes their
-- announcements in the same statement; the cascade only covers a hard delete.
--
-- Expand-only: a nullable column the previous build never reads, indexes
-- over rows that do not exist yet, and a new function. Safe for the rolling
-- deploy.
-- Nothing is backfilled: only events created after this deploy get a card.
ALTER TABLE posts ADD COLUMN IF NOT EXISTS event_id bigint;--> statement-breakpoint
ALTER TABLE posts DROP CONSTRAINT IF EXISTS posts_event_id_events_id_fk;--> statement-breakpoint
ALTER TABLE posts ADD CONSTRAINT posts_event_id_events_id_fk
  FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE CASCADE NOT VALID;--> statement-breakpoint
ALTER TABLE posts VALIDATE CONSTRAINT posts_event_id_events_id_fk;--> statement-breakpoint
-- One announcement per event and group, live rows only. It is also what the
-- home feed's "once per feed" lookup and the cascade above read.
CREATE UNIQUE INDEX IF NOT EXISTS posts_event_id_group_id_key ON posts (event_id, group_id)
  WHERE event_id IS NOT NULL AND deleted_at IS NULL;--> statement-breakpoint
-- What the sync's "has this event any card" probe and the FK cascade read:
-- the unique index above is partial on `deleted_at IS NULL` and serves
-- neither.
CREATE INDEX IF NOT EXISTS posts_event_id_idx ON posts (event_id)
  WHERE event_id IS NOT NULL;--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- app_sync_event_cards — THE ONE WRITER OF `posts.event_id`
-- ---------------------------------------------------------------------------
--
-- SECURITY DEFINER BECAUSE AN EVENT'S CARDS LIVE IN GROUPS ITS EDITOR MAY NOT
-- READ. An admin of open group A edits an event also shared in private group
-- B, which they are not in: under their row-level security B's card is
-- invisible, so a sync written as their own SQL could neither update nor
-- retire it, and its "no card here yet" probe missed it and tried to insert a
-- second one, which `posts_all` refused and rolled the whole edit back. And
-- the eligibility rule has to read every host group, not the ones the caller
-- happens to see.
--
-- So the function re-checks the caller itself — the event's creator, or an
-- admin of one of its groups (`app_is_group_admin`, which also covers a
-- parent group's admin: the group PATCH below is theirs to make) — and then
-- works on the whole event:
--
--   ELIGIBLE: every live group the event is shared in, except an open
--   (`public_group`) group when the event is members-only. That is
--   `app_can_see_group_content` read the other way round: its only arm that
--   admits somebody who is NOT a member is `privacy_level = 'public_group'`,
--   and a members-only event is listed to the members of any of its groups
--   (`eventListed`). So everyone who reads a card may list its event — a
--   Skjult (`secret_group`) group's posts are members-only and keep theirs.
--   A deleted event has no eligible group, so a call after the soft delete
--   retires every card.
--
--   1. a live card in a group no longer eligible is soft-deleted;
--   2. with a body, every remaining live card gets it and `edited_at` (an
--      edit: the card redraws in place, the feeds' tokens move);
--   3. with a body, an eligible group without a live card gets one — on
--      create always, otherwise only for an event that already has cards, so
--      editing an event from before this feature does not give it a "new"
--      card on top of a feed.
--
-- Without a body (deleting the event, a group's privacy changing) only step
-- 1 runs. Nothing here notifies anybody.
CREATE OR REPLACE FUNCTION app_sync_event_cards(
  p_event_id bigint,
  p_body_raw text,
  p_body_html text,
  p_body_blocks jsonb,
  p_created boolean
) RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_me bigint := app_current_user_id();
  v_groups bigint[];
BEGIN
  IF v_me IS NULL OR NOT EXISTS (
    SELECT 1 FROM events e
     WHERE e.id = p_event_id
       AND (e.author_id = v_me
            OR EXISTS (SELECT 1 FROM event_groups eg
                        WHERE eg.event_id = e.id AND app_is_group_admin(eg.group_id)))
  ) THEN
    RAISE EXCEPTION 'not an editor of event %', p_event_id
      USING ERRCODE = 'insufficient_privilege';
  END IF;

  v_groups := ARRAY(
    SELECT eg.group_id
      FROM event_groups eg
      JOIN events e ON e.id = eg.event_id
      JOIN groups g ON g.id = eg.group_id
     WHERE eg.event_id = p_event_id
       AND e.deleted_at IS NULL
       AND g.deleted_at IS NULL
       AND (NOT e.is_private OR g.privacy_level <> 'public_group'));

  UPDATE posts
     SET deleted_at = now()
   WHERE event_id = p_event_id
     AND deleted_at IS NULL
     AND NOT (group_id = ANY (v_groups));

  IF p_body_raw IS NULL THEN
    RETURN;
  END IF;

  IF NOT p_created THEN
    UPDATE posts
       SET body_raw = p_body_raw, body_html = p_body_html,
           body_blocks = p_body_blocks, edited_at = now()
     WHERE event_id = p_event_id
       AND deleted_at IS NULL;
  END IF;

  IF p_created OR EXISTS (SELECT 1 FROM posts a WHERE a.event_id = p_event_id) THEN
    INSERT INTO posts (container_type, container_id, group_id, author_id,
                       body_raw, body_html, body_blocks, event_id,
                       bumped_at, published_at)
    SELECT 'group', el.group_id, el.group_id, e.author_id,
           p_body_raw, p_body_html, p_body_blocks, e.id, now(), now()
      FROM unnest(v_groups) AS el(group_id)
      JOIN events e ON e.id = p_event_id
     WHERE NOT EXISTS (
       SELECT 1 FROM posts c
        WHERE c.event_id = p_event_id AND c.group_id = el.group_id
          AND c.deleted_at IS NULL);
  END IF;
END
$$;--> statement-breakpoint

COMMENT ON FUNCTION app_sync_event_cards(bigint, text, text, jsonb, boolean) IS
  'Writes an event''s feed cards (posts.event_id) in every eligible host group, '
  'retires the ineligible ones. Caller must be the event''s creator or an admin '
  'of one of its groups. NULL body: retire only.';--> statement-breakpoint

REVOKE ALL ON FUNCTION app_sync_event_cards(bigint, text, text, jsonb, boolean) FROM PUBLIC;--> statement-breakpoint

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'theta_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION app_sync_event_cards(bigint, text, text, jsonb, boolean) TO theta_app';
  END IF;
END $$;