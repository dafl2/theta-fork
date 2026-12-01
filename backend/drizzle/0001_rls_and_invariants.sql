-- ===========================================================================
-- ROW-LEVEL SECURITY + the invariants that need more than a CHECK constraint.
--
-- This migration is hand-written (drizzle-kit generate --custom); drizzle-kit
-- does not model policies, roles or triggers, and it must not try to "revert"
-- them on the next generate. It is idempotent.
--
-- THE CONTRACT
-- ------------
-- Everything below keys off ONE setting: `app.user_id`.
--
--   * A request handler opens a transaction and, as its FIRST statement, sets
--     the viewer:
--
--         BEGIN;
--         SELECT set_config('app.user_id', '4711', true);   -- or: SET LOCAL app.user_id = '4711'
--         ... queries ...
--         COMMIT;
--
--     `set_config(key, value, true)` is the parameterisable form of SET LOCAL.
--     The `true` is what makes it TRANSACTION-local, and that is not a style
--     choice: under PgBouncer in transaction pooling mode a server connection
--     is handed to whoever asks next, so a session-scoped `SET` would leak one
--     user's identity into the next user's request.
--
--   * An ANONYMOUS request leaves it unset, or sets it to ''. Both read back as
--     NULL and the policies then admit public groups only.
--
--   * Migrations, pg-boss and admin tooling connect as the OWNER role, which
--     holds BYPASSRLS. Nothing they do is filtered. A request handler must
--     never use that connection.
--
-- RLS IS A BACKSTOP, NOT THE MECHANISM. Reads still go through the repository
-- layer and still apply src/db/visibility.ts — that is what makes a query use
-- the right index. RLS is what makes a repository that FORGETS return zero
-- rows instead of everything. The old system had no backstop: privacy was
-- enforced only inside plugin controllers, and the stock Discourse endpoints
-- proxied next to them were not, which leaked private and secret group posts
-- to anonymous requests in production (PR #107).
-- ===========================================================================

-- --- 1. The viewer ---------------------------------------------------------

CREATE OR REPLACE FUNCTION app_current_user_id() RETURNS bigint
  LANGUAGE sql STABLE PARALLEL SAFE
AS $$
  SELECT nullif(current_setting('app.user_id', true), '')::bigint
$$;--> statement-breakpoint

COMMENT ON FUNCTION app_current_user_id() IS
  'The viewer of the current transaction, or NULL for anonymous. Set with select set_config(''app.user_id'', <id>, true) INSIDE the transaction.';--> statement-breakpoint

-- --- 2. The predicates, once -----------------------------------------------
-- SECURITY DEFINER so the helper is not itself filtered by the policies that
-- call it (a policy on `groups` that read `groups` through an INVOKER function
-- would recurse). They read only membership/participation facts, never content.

CREATE OR REPLACE FUNCTION app_is_active_member(p_group_id bigint) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER PARALLEL SAFE
  SET search_path = public, pg_temp
AS $$
  SELECT p_group_id IS NOT NULL
     AND app_current_user_id() IS NOT NULL
     AND EXISTS (
           SELECT 1 FROM memberships m
           WHERE m.group_id = p_group_id
             AND m.user_id  = app_current_user_id()
             AND m.status   = 'active'
         )
$$;--> statement-breakpoint

-- CONTENT rule: public group, or an active membership.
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
      OR app_is_active_member(p_group_id)
$$;--> statement-breakpoint

-- Group admin, including the admin a parent group's admins inherit
-- (Theta::GroupAccess#parent_admin?). Used by the WRITE policies only.
CREATE OR REPLACE FUNCTION app_is_group_admin(p_group_id bigint) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER PARALLEL SAFE
  SET search_path = public, pg_temp
AS $$
  SELECT p_group_id IS NOT NULL
     AND app_current_user_id() IS NOT NULL
     AND EXISTS (
           SELECT 1 FROM memberships m
           WHERE m.user_id = app_current_user_id()
             AND m.status  = 'active'
             AND m.role    = 'admin'
             AND (
               m.group_id = p_group_id
               OR m.group_id = (SELECT g.parent_id FROM groups g WHERE g.id = p_group_id)
             )
         )
$$;--> statement-breakpoint

-- PARTICIPATION rule for conversations.
CREATE OR REPLACE FUNCTION app_is_participant(p_conversation_id bigint) RETURNS boolean
  LANGUAGE sql STABLE SECURITY DEFINER PARALLEL SAFE
  SET search_path = public, pg_temp
AS $$
  SELECT p_conversation_id IS NOT NULL
     AND app_current_user_id() IS NOT NULL
     AND EXISTS (
           SELECT 1 FROM conversation_participants cp
           WHERE cp.conversation_id = p_conversation_id
             AND cp.user_id = app_current_user_id()
         )
$$;--> statement-breakpoint

-- --- 3. The application role ------------------------------------------------
-- Not the owner, no BYPASSRLS. This is the only role a request handler uses.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'theta_app') THEN
    CREATE ROLE theta_app LOGIN PASSWORD 'theta_app';
  END IF;
END
$$;--> statement-breakpoint

GRANT USAGE ON SCHEMA public TO theta_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO theta_app;--> statement-breakpoint
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO theta_app;--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO theta_app;--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO theta_app;--> statement-breakpoint

-- --- 4. Policies ------------------------------------------------------------
-- FORCE so the owner is filtered too if it is ever demoted from superuser; the
-- migration/job role bypasses via BYPASSRLS, which is the explicit, auditable
-- escape hatch rather than an accident of ownership.
--
-- READ policies are the backstop that matters — the leak this whole design
-- answers was a read leak. WRITE policies are deliberately coarse: they stop a
-- write from crossing a privacy boundary, they do NOT decide authorship or
-- moderation rights. "May this user edit THIS post" stays in the service
-- layer, where it can produce a 403 with a message.

-- groups: EXISTENCE on read. Secret groups vanish for non-members; private
-- groups keep their shell so they can be found and applied to.
ALTER TABLE groups ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE groups FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS groups_select ON groups;--> statement-breakpoint
CREATE POLICY groups_select ON groups FOR SELECT
  USING (
    deleted_at IS NULL
    AND (privacy_level <> 'secret_group' OR app_is_active_member(id))
  );--> statement-breakpoint
-- Anyone signed in may create a group; they become its admin immediately after.
DROP POLICY IF EXISTS groups_insert ON groups;--> statement-breakpoint
CREATE POLICY groups_insert ON groups FOR INSERT
  WITH CHECK (app_current_user_id() IS NOT NULL);--> statement-breakpoint
DROP POLICY IF EXISTS groups_update ON groups;--> statement-breakpoint
CREATE POLICY groups_update ON groups FOR UPDATE
  USING (app_is_group_admin(id))
  WITH CHECK (app_is_group_admin(id));--> statement-breakpoint
DROP POLICY IF EXISTS groups_delete ON groups;--> statement-breakpoint
CREATE POLICY groups_delete ON groups FOR DELETE
  USING (app_is_group_admin(id));--> statement-breakpoint

-- posts: the CONTENT rule, or participation for a conversation post.
-- One predicate, one column — that is what the denormalised posts.group_id
-- buys, and why this policy is cheap enough to leave switched on.
ALTER TABLE posts ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE posts FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS posts_all ON posts;--> statement-breakpoint
CREATE POLICY posts_all ON posts FOR ALL
  USING (
    CASE WHEN container_type = 'conversation'
      THEN app_is_participant(container_id)
      ELSE app_can_see_group_content(group_id)
    END
  )
  WITH CHECK (
    CASE WHEN container_type = 'conversation'
      THEN app_is_participant(container_id)
      ELSE app_can_see_group_content(group_id)
    END
  );--> statement-breakpoint

-- post_attachments: inherits its post's verdict. The subquery is itself
-- filtered by posts_all, so this restates nothing.
ALTER TABLE post_attachments ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE post_attachments FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS post_attachments_all ON post_attachments;--> statement-breakpoint
CREATE POLICY post_attachments_all ON post_attachments FOR ALL
  USING (EXISTS (SELECT 1 FROM posts p WHERE p.id = post_attachments.post_id))
  WITH CHECK (EXISTS (SELECT 1 FROM posts p WHERE p.id = post_attachments.post_id));--> statement-breakpoint

-- conversations: participation, and nothing else. There is no public DM.
-- INSERT is the one exception: the creator's participant row does not exist
-- until the conversation does.
--
-- THAT EXCEPTION IS NARROWER THAN IT LOOKS, and the DM repository depends on
-- knowing it. Postgres applies the SELECT policy to a RETURNING clause, so
--     INSERT INTO conversations (...) RETURNING id
-- is refused even though the INSERT itself is admitted: at that instant
-- `app_is_participant(id)` is false for everyone. `src/data/dms.ts`
-- (`reserveConversationId`) therefore draws the id from the sequence FIRST and
-- inserts it explicitly, which needs no RETURNING. That is not a workaround to
-- be tidied away — deleting it puts `POST /theta/conversations` back to
-- failing, and widening `conversations_select` to `OR created_by_id =
-- app_current_user_id()` to allow the RETURNING would leave a creator able to
-- read a conversation they have since left. Verified empirically during the
-- port; see test/dms.test.ts.
ALTER TABLE conversations ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE conversations FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS conversations_select ON conversations;--> statement-breakpoint
CREATE POLICY conversations_select ON conversations FOR SELECT
  USING (app_is_participant(id));--> statement-breakpoint
DROP POLICY IF EXISTS conversations_insert ON conversations;--> statement-breakpoint
CREATE POLICY conversations_insert ON conversations FOR INSERT
  WITH CHECK (app_current_user_id() IS NOT NULL);--> statement-breakpoint
DROP POLICY IF EXISTS conversations_update ON conversations;--> statement-breakpoint
CREATE POLICY conversations_update ON conversations FOR UPDATE
  USING (app_is_participant(id))
  WITH CHECK (app_is_participant(id));--> statement-breakpoint
DROP POLICY IF EXISTS conversations_delete ON conversations;--> statement-breakpoint
CREATE POLICY conversations_delete ON conversations FOR DELETE
  USING (app_is_participant(id));--> statement-breakpoint

-- messages: participation in the owning conversation.
ALTER TABLE messages ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE messages FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS messages_all ON messages;--> statement-breakpoint
CREATE POLICY messages_all ON messages FOR ALL
  USING (app_is_participant(conversation_id))
  WITH CHECK (app_is_participant(conversation_id));--> statement-breakpoint

-- --- 5. Invariants a CHECK constraint cannot express -------------------------

-- Sub-groups are at most two levels deep: a group with a parent may not itself
-- be a parent. The old system enforced this in a Ruby validation only, so any
-- path that did not go through the model could build a chain.
CREATE OR REPLACE FUNCTION groups_enforce_depth() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.parent_id IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM groups p WHERE p.id = NEW.parent_id AND p.parent_id IS NOT NULL) THEN
      RAISE EXCEPTION 'group % cannot have parent %: sub-groups are one level deep', NEW.id, NEW.parent_id
        USING ERRCODE = 'check_violation';
    END IF;
    IF EXISTS (SELECT 1 FROM groups c WHERE c.parent_id = NEW.id) THEN
      RAISE EXCEPTION 'group % has sub-groups and cannot itself become a sub-group', NEW.id
        USING ERRCODE = 'check_violation';
    END IF;
    -- A sub-group may not be less restrictive than its parent.
    IF EXISTS (
      SELECT 1 FROM groups p
      WHERE p.id = NEW.parent_id
        AND array_position(ARRAY['public_group','private_group','secret_group']::text[], NEW.privacy_level::text)
          < array_position(ARRAY['public_group','private_group','secret_group']::text[], p.privacy_level::text)
    ) THEN
      RAISE EXCEPTION 'sub-group % cannot be less restrictive than its parent %', NEW.id, NEW.parent_id
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint

DROP TRIGGER IF EXISTS groups_enforce_depth_trg ON groups;--> statement-breakpoint
CREATE TRIGGER groups_enforce_depth_trg
  BEFORE INSERT OR UPDATE OF parent_id, privacy_level ON groups
  FOR EACH ROW EXECUTE FUNCTION groups_enforce_depth();--> statement-breakpoint

-- posts.group_id must agree with the group the container belongs to. The
-- denormalisation is what the RLS policy trusts, so it is enforced, not
-- assumed. (container_type='group' is already covered by a CHECK constraint.)
CREATE OR REPLACE FUNCTION posts_enforce_container() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.container_type = 'group' THEN
    IF NOT EXISTS (SELECT 1 FROM groups g WHERE g.id = NEW.container_id) THEN
      RAISE EXCEPTION 'post container group % does not exist', NEW.container_id
        USING ERRCODE = 'foreign_key_violation';
    END IF;
  ELSIF NEW.container_type = 'event' THEN
    IF NOT EXISTS (SELECT 1 FROM events e WHERE e.id = NEW.container_id) THEN
      RAISE EXCEPTION 'post container event % does not exist', NEW.container_id
        USING ERRCODE = 'foreign_key_violation';
    END IF;
    -- The denormalised group must be one the event actually appears in.
    IF NOT EXISTS (
      SELECT 1 FROM event_groups eg
      WHERE eg.event_id = NEW.container_id AND eg.group_id = NEW.group_id
    ) THEN
      RAISE EXCEPTION 'post group % is not one of event %''s groups', NEW.group_id, NEW.container_id
        USING ERRCODE = 'check_violation';
    END IF;
  ELSIF NEW.container_type = 'conversation' THEN
    IF NOT EXISTS (SELECT 1 FROM conversations c WHERE c.id = NEW.container_id) THEN
      RAISE EXCEPTION 'post container conversation % does not exist', NEW.container_id
        USING ERRCODE = 'foreign_key_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint

DROP TRIGGER IF EXISTS posts_enforce_container_trg ON posts;--> statement-breakpoint
CREATE TRIGGER posts_enforce_container_trg
  BEFORE INSERT OR UPDATE OF container_type, container_id, group_id ON posts
  FOR EACH ROW EXECUTE FUNCTION posts_enforce_container();
