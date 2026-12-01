-- OSO-1556 — THE PICTURE AN OPEN INVITATION LINK UNFURLS INTO.
--
-- A link pasted into Messenger, SMS or WhatsApp now draws the group's own
-- card: its picture and its privacy level, beside the name 0027 already
-- gives. The product owner decided on 2026-11-18 that holding the link is
-- holding the group (one tap joins it and shows everything), so withholding
-- these from the holder protects nothing.
--
-- A NEW FUNCTION, NOT A WIDER 0027 ONE: `app_group_invite_link_by_token_hash`
-- keeps its RETURNS shape (a changed shape breaks the rollout window, when the
-- old pods still read the old columns). Token-keyed and SECURITY DEFINER for
-- 0027's reason: the reader is anonymous or a stranger, and the group may be
-- Skjult or a members-only sub-group, which `groups_select` hides from them.
-- A revoked link or a deleted group returns nothing, as there.

CREATE OR REPLACE FUNCTION app_group_invite_link_preview_by_token_hash(p_token_hash text)
RETURNS TABLE (
  privacy_level  privacy_level,
  cover_image_id bigint
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT g.privacy_level, g.cover_image_id
  FROM group_invite_links l
  JOIN groups g ON g.id = l.group_id
  WHERE l.token_hash = p_token_hash
    AND l.revoked_at IS NULL
    AND g.deleted_at IS NULL
$$;--> statement-breakpoint

REVOKE ALL ON FUNCTION app_group_invite_link_preview_by_token_hash(text) FROM PUBLIC;--> statement-breakpoint

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'theta_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION app_group_invite_link_preview_by_token_hash(text) TO theta_app';
  END IF;
END $$;
