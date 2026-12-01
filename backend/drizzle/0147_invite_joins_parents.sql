ALTER TABLE "memberships" ADD COLUMN "via_group_id" bigint;--> statement-breakpoint
ALTER TABLE "memberships" ADD COLUMN "invited_by_id" bigint;--> statement-breakpoint
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_via_group_id_groups_id_fk" FOREIGN KEY ("via_group_id") REFERENCES "public"."groups"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_invited_by_id_users_id_fk" FOREIGN KEY ("invited_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "memberships_via_group_id_idx" ON "memberships" USING btree ("via_group_id") WHERE "memberships"."via_group_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "memberships_invited_by_id_idx" ON "memberships" USING btree ("invited_by_id") WHERE "memberships"."invited_by_id" IS NOT NULL;--> statement-breakpoint

-- --- OSO-1495 (D9 revised): an invite to a members-only sub-group joins its parents.
--
-- An `invited` row grants nothing (src/db/visibility.ts), so the parent guard
-- lets it through: a named invitation to somebody outside the parent can be
-- stored, and accepting it writes the parents first (modules/groups/
-- parent-chain.ts), top-down, before the guard checks the sub-group row.
-- Otherwise unchanged from 0135.
CREATE OR REPLACE FUNCTION memberships_enforce_parent() RETURNS trigger
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.status NOT IN ('active', 'pending') THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND NEW.status = OLD.status
     AND NEW.group_id = OLD.group_id AND NEW.user_id = OLD.user_id THEN
    RETURN NEW;
  END IF;
  IF EXISTS (SELECT 1 FROM groups g
              WHERE g.id = NEW.group_id
                AND g.parent_id IS NOT NULL
                AND g.audience = 'members_only')
     AND NOT EXISTS (SELECT 1 FROM users u WHERE u.id = NEW.user_id AND u.is_bot)
     AND NOT EXISTS (SELECT 1 FROM groups g
                       JOIN effective_memberships pem
                         ON pem.group_id = g.parent_id
                        AND pem.user_id = NEW.user_id
                        AND pem.is_content_visible
                      WHERE g.id = NEW.group_id) THEN
    RAISE EXCEPTION 'user % is not a member of the parent of group %', NEW.user_id, NEW.group_id
      USING ERRCODE = 'check_violation', CONSTRAINT = 'memberships_parent_required';
  END IF;
  RETURN NEW;
END
$$;--> statement-breakpoint

-- The D8 sweep likewise leaves `invited` rows alone: an invitation stays
-- live when its holder leaves (or is refused by) the parent, and accepting it
-- brings them back in. Otherwise unchanged from 0135.
CREATE OR REPLACE FUNCTION app_enforce_members_only(p_user_ids bigint[], p_group_ids bigint[])
  RETURNS void
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
BEGIN
  IF p_group_ids IS NULL OR cardinality(p_group_ids) = 0 THEN RETURN; END IF;

  UPDATE memberships m
     SET status = 'banned',
         role = 'member',
         banned_until = m.suspended_until,
         ban_reason = m.suspension_reason
    FROM groups g
   WHERE g.id = m.group_id
     AND g.id = ANY (p_group_ids)
     AND g.parent_id IS NOT NULL
     AND g.audience = 'members_only'
     AND (p_user_ids IS NULL OR m.user_id = ANY (p_user_ids))
     AND m.status = 'active'
     AND m.suspended_until > now()
     AND NOT EXISTS (SELECT 1 FROM users u WHERE u.id = m.user_id AND u.is_bot)
     AND NOT EXISTS (
       SELECT 1 FROM effective_memberships pem
        WHERE pem.group_id = g.parent_id
          AND pem.user_id = m.user_id
          AND pem.is_content_visible);

  DELETE FROM memberships m
   USING groups g
   WHERE g.id = m.group_id
     AND g.id = ANY (p_group_ids)
     AND g.parent_id IS NOT NULL
     AND g.audience = 'members_only'
     AND (p_user_ids IS NULL OR m.user_id = ANY (p_user_ids))
     AND m.status IN ('active', 'pending')
     AND NOT EXISTS (SELECT 1 FROM users u WHERE u.id = m.user_id AND u.is_bot)
     AND NOT EXISTS (
       SELECT 1 FROM effective_memberships pem
        WHERE pem.group_id = g.parent_id
          AND pem.user_id = m.user_id
          AND pem.is_content_visible);
END
$$;--> statement-breakpoint

REVOKE EXECUTE ON FUNCTION app_enforce_members_only(bigint[], bigint[]) FROM PUBLIC;--> statement-breakpoint

-- The parents an invitation to p_group_id must also join, ROOT FIRST: walk up
-- while the current group is a members-only sub-group; its parent is
-- required. Empty for a top-level or open group. SECURITY DEFINER because the
-- invitee may not see a Skjult parent yet, and the token they hold is what
-- opens it (the link page names it, D9); only id and name leave here.
CREATE OR REPLACE FUNCTION app_invite_parent_chain(p_group_id bigint)
  RETURNS TABLE (group_id bigint, name text, distance int)
  LANGUAGE sql STABLE SECURITY DEFINER ROWS 2
  SET search_path = public, pg_temp
AS $$
  WITH RECURSIVE up(child_id, parent_id, distance) AS (
    SELECT g.id, g.parent_id, 1 FROM groups g
     WHERE g.id = p_group_id AND g.parent_id IS NOT NULL AND g.audience = 'members_only'
    UNION ALL
    SELECT g.id, g.parent_id, up.distance + 1
      FROM up JOIN groups g ON g.id = up.parent_id
     WHERE g.parent_id IS NOT NULL AND g.audience = 'members_only' AND up.distance < 16
  )
  SELECT p.id, p.name::text, up.distance
    FROM up JOIN groups p ON p.id = up.parent_id
   WHERE p.deleted_at IS NULL
   ORDER BY up.distance DESC
$$;--> statement-breakpoint

-- An OPEN-LINK SIGNUP into a members-only sub-group (OSO-1495): at activation,
-- before the placeholder rows are flipped, join the parents each of them
-- requires, root first, tagged with the sub-group and the link's maker. Same
-- scope as app_activate_link_invited_memberships (live links the person
-- actually followed). A chain holding a ban or expulsion is skipped whole, and
-- its sub-group row then stays `invited` (see below): the account still
-- activates. Returns the parent rows it made active, for the notifications
-- the route sends after commit. Activation has no viewer, hence DEFINER.
CREATE OR REPLACE FUNCTION app_join_link_parent_chains(p_user_id bigint)
  RETURNS TABLE (parent_id bigint, via_id bigint, inviter_id bigint)
  LANGUAGE plpgsql SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
DECLARE
  r record;
  p record;
BEGIN
  FOR r IN
    SELECT m.group_id AS gid,
           (SELECT l.created_by_id
              FROM group_invite_link_joins j
              JOIN group_invite_links l ON l.id = j.link_id
             WHERE j.user_id = p_user_id AND l.group_id = m.group_id AND l.revoked_at IS NULL
             ORDER BY j.created_at DESC LIMIT 1) AS inviter
      FROM memberships m
     WHERE m.user_id = p_user_id
       AND m.status = 'invited'
       AND EXISTS (
         SELECT 1
           FROM group_invite_link_joins j
           JOIN group_invite_links l ON l.id = j.link_id
          WHERE j.user_id = p_user_id
            AND l.group_id = m.group_id
            AND l.revoked_at IS NULL)
  LOOP
    IF EXISTS (SELECT 1 FROM app_invite_parent_chain(r.gid) c
                 JOIN memberships x ON x.group_id = c.group_id AND x.user_id = p_user_id
                WHERE x.status IN ('banned', 'expelled')) THEN
      CONTINUE;
    END IF;
    FOR p IN SELECT c.group_id AS id FROM app_invite_parent_chain(r.gid) c ORDER BY c.distance DESC LOOP
      CONTINUE WHEN EXISTS (SELECT 1 FROM effective_memberships em
                             WHERE em.group_id = p.id AND em.user_id = p_user_id AND em.is_content_visible);
      UPDATE memberships x
         SET status = 'active', joined_at = now(), via_group_id = r.gid, invited_by_id = r.inviter
       WHERE x.user_id = p_user_id AND x.group_id = p.id AND x.status IN ('invited', 'pending');
      IF NOT FOUND THEN
        INSERT INTO memberships (user_id, group_id, status, role, joined_at, via_group_id, invited_by_id)
        VALUES (p_user_id, p.id, 'active', 'member', now(), r.gid, r.inviter);
      END IF;
      parent_id := p.id; via_id := r.gid; inviter_id := r.inviter;
      RETURN NEXT;
    END LOOP;
  END LOOP;
END
$$;--> statement-breakpoint

REVOKE ALL ON FUNCTION app_join_link_parent_chains(bigint) FROM PUBLIC;--> statement-breakpoint

-- It names Skjult groups to anybody who may call it: the app only.
REVOKE ALL ON FUNCTION app_invite_parent_chain(bigint) FROM PUBLIC;--> statement-breakpoint

-- As in 0027, plus one clause: a members-only sub-group row whose parent the
-- person is (still) not in stays `invited` rather than tripping the parent
-- guard and failing the whole activation (a ban in the chain, above).
CREATE OR REPLACE FUNCTION app_activate_link_invited_memberships(p_user_id bigint)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  UPDATE memberships m
     SET status = 'active', joined_at = now()
   WHERE m.user_id = p_user_id
     AND m.status = 'invited'
     AND EXISTS (
       SELECT 1
         FROM group_invite_link_joins j
         JOIN group_invite_links l ON l.id = j.link_id
        WHERE j.user_id = p_user_id
          AND l.group_id = m.group_id
          AND l.revoked_at IS NULL
     )
     AND NOT EXISTS (
       SELECT 1 FROM groups g
        WHERE g.id = m.group_id
          AND g.parent_id IS NOT NULL
          AND g.audience = 'members_only'
          AND NOT EXISTS (
            SELECT 1 FROM effective_memberships pem
             WHERE pem.group_id = g.parent_id
               AND pem.user_id = p_user_id
               AND pem.is_content_visible))
$$;--> statement-breakpoint

-- Who made the live link behind a token (OSO-1495): the "inviteret af" on a
-- parent row its joiner gets. Token-keyed like the 0027 lookup, whose
-- RETURNS shape stays as it is.
CREATE OR REPLACE FUNCTION app_group_invite_link_creator_by_token_hash(p_token_hash text)
  RETURNS bigint
  LANGUAGE sql STABLE SECURITY DEFINER
  SET search_path = public, pg_temp
AS $$
  SELECT l.created_by_id FROM group_invite_links l
   WHERE l.token_hash = p_token_hash AND l.revoked_at IS NULL
   LIMIT 1
$$;--> statement-breakpoint

REVOKE ALL ON FUNCTION app_group_invite_link_creator_by_token_hash(text) FROM PUBLIC;--> statement-breakpoint

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'theta_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION app_group_invite_link_creator_by_token_hash(text) TO theta_app';
    EXECUTE 'GRANT EXECUTE ON FUNCTION app_join_link_parent_chains(bigint) TO theta_app';
    EXECUTE 'GRANT EXECUTE ON FUNCTION app_invite_parent_chain(bigint) TO theta_app';
  END IF;
END $$;
