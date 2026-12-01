-- ===========================================================================
-- INTEROP: connected apps, Theta as an OIDC provider, external verification
-- and native action cards. Generic — which apps and providers exist is
-- configuration (tools/interop-admin.ts), and all of it sits behind
-- THETA_INTEROP (src/modules/interop/flag.ts). The RLS decision for each table
-- is argued in src/modules/interop/README.md; the short form is beside each.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 1. CONNECTED APPS — the OIDC clients, and what the App API acts as
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS connected_apps (
  id                        bigint PRIMARY KEY DEFAULT gen_public_id('connected_apps'::regclass),
  slug                      text NOT NULL,
  name                      text NOT NULL,
  description               text,
  logo_url                  text,
  client_id                 text NOT NULL,
  client_secret_hash        text NOT NULL,
  redirect_uris             text[] NOT NULL DEFAULT '{}',
  post_logout_redirect_uris text[] NOT NULL DEFAULT '{}',
  webhook_url               text,
  webhook_secret_enc        text,
  bot_user_id               bigint,
  created_at                timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT connected_apps_bot_user_id_fkey FOREIGN KEY (bot_user_id)
    REFERENCES users(id) ON DELETE SET NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS connected_apps_slug_key ON connected_apps (slug);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS connected_apps_client_id_key ON connected_apps (client_id);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS connected_app_groups (
  app_id       bigint NOT NULL,
  group_id     bigint NOT NULL,
  installed_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT connected_app_groups_pkey PRIMARY KEY (app_id, group_id),
  CONSTRAINT connected_app_groups_app_id_fkey FOREIGN KEY (app_id)
    REFERENCES connected_apps(id) ON DELETE CASCADE,
  CONSTRAINT connected_app_groups_group_id_fkey FOREIGN KEY (group_id)
    REFERENCES groups(id) ON DELETE CASCADE
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS connected_app_groups_group_id_idx ON connected_app_groups (group_id);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS connected_app_consents (
  user_id    bigint NOT NULL,
  app_id     bigint NOT NULL,
  scopes     text[] NOT NULL DEFAULT '{}',
  granted_at timestamptz NOT NULL DEFAULT now(),
  revoked_at timestamptz,
  CONSTRAINT connected_app_consents_pkey PRIMARY KEY (user_id, app_id),
  CONSTRAINT connected_app_consents_user_id_fkey FOREIGN KEY (user_id)
    REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT connected_app_consents_app_id_fkey FOREIGN KEY (app_id)
    REFERENCES connected_apps(id) ON DELETE CASCADE
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS connected_app_consents_app_id_idx ON connected_app_consents (app_id);--> statement-breakpoint

-- The oidc-provider adapter's store. Opaque payloads keyed by unguessable ids.
CREATE TABLE IF NOT EXISTS oidc_payloads (
  id          text NOT NULL,
  type        text NOT NULL,
  payload     jsonb NOT NULL,
  grant_id    text,
  user_code   text,
  uid         text,
  expires_at  timestamptz,
  consumed_at timestamptz,
  CONSTRAINT oidc_payloads_pkey PRIMARY KEY (type, id)
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS oidc_payloads_grant_id_idx ON oidc_payloads (grant_id);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS oidc_payloads_user_code_idx ON oidc_payloads (user_code);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS oidc_payloads_uid_idx ON oidc_payloads (uid);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS oidc_payloads_expires_at_idx ON oidc_payloads (expires_at);--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 2. EXTERNAL VERIFICATION
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS verification_providers (
  id                 bigint PRIMARY KEY DEFAULT gen_public_id('verification_providers'::regclass),
  slug               text NOT NULL,
  name               text NOT NULL,
  short_name         text NOT NULL,
  issuer             text NOT NULL,
  client_id          text NOT NULL,
  client_secret_enc  text NOT NULL,
  scopes             text NOT NULL,
  badge_claim        text,
  verify_label       text NOT NULL,
  signup_label       text,
  webhook_secret_enc text,
  created_at         timestamptz NOT NULL DEFAULT now()
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS verification_providers_slug_key ON verification_providers (slug);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS user_verifications (
  user_id      bigint NOT NULL,
  provider_id  bigint NOT NULL,
  external_sub text NOT NULL,
  claims       jsonb NOT NULL DEFAULT '{}'::jsonb,
  verified_at  timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  revoked_at   timestamptz,
  CONSTRAINT user_verifications_pkey PRIMARY KEY (user_id, provider_id),
  CONSTRAINT user_verifications_user_id_fkey FOREIGN KEY (user_id)
    REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT user_verifications_provider_id_fkey FOREIGN KEY (provider_id)
    REFERENCES verification_providers(id) ON DELETE CASCADE
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS user_verifications_provider_id_external_sub_key
  ON user_verifications (provider_id, external_sub);--> statement-breakpoint

CREATE TABLE IF NOT EXISTS group_verification_rules (
  id          bigint PRIMARY KEY DEFAULT gen_public_id('group_verification_rules'::regclass),
  group_id    bigint NOT NULL,
  provider_id bigint NOT NULL,
  kind        text NOT NULL,
  claim_path  text NOT NULL,
  equals      jsonb NOT NULL,
  CONSTRAINT group_verification_rules_group_id_fkey FOREIGN KEY (group_id)
    REFERENCES groups(id) ON DELETE CASCADE,
  CONSTRAINT group_verification_rules_provider_id_fkey FOREIGN KEY (provider_id)
    REFERENCES verification_providers(id) ON DELETE CASCADE,
  CONSTRAINT group_verification_rules_kind_check CHECK (kind IN ('require', 'auto_join'))
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS group_verification_rules_group_provider_kind_path_key
  ON group_verification_rules (group_id, provider_id, kind, claim_path);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS group_verification_rules_provider_id_idx
  ON group_verification_rules (provider_id);--> statement-breakpoint

-- A membership an auto_join rule made, which the same rules may take away.
-- The CHECK and the FK below are added NOT VALID and validated in their own
-- statements (0096's pattern): the scan of `memberships` / `posts` then takes
-- a lock that lets writes through, instead of blocking them for its length.
ALTER TABLE memberships ADD COLUMN IF NOT EXISTS source text;--> statement-breakpoint
ALTER TABLE memberships DROP CONSTRAINT IF EXISTS memberships_source_check;--> statement-breakpoint
ALTER TABLE memberships ADD CONSTRAINT memberships_source_check
  CHECK (source IS NULL OR source = 'verification') NOT VALID;--> statement-breakpoint
ALTER TABLE memberships VALIDATE CONSTRAINT memberships_source_check;--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 3. POSTS AND CARDS FROM APPS
-- ---------------------------------------------------------------------------
ALTER TABLE posts ADD COLUMN IF NOT EXISTS via_app_id bigint;--> statement-breakpoint
ALTER TABLE posts DROP CONSTRAINT IF EXISTS posts_via_app_id_connected_apps_id_fk;--> statement-breakpoint
ALTER TABLE posts ADD CONSTRAINT posts_via_app_id_connected_apps_id_fk
  FOREIGN KEY (via_app_id) REFERENCES connected_apps(id) ON DELETE SET NULL NOT VALID;--> statement-breakpoint
ALTER TABLE posts VALIDATE CONSTRAINT posts_via_app_id_connected_apps_id_fk;--> statement-breakpoint
-- The posts that came in through an app: what `ON DELETE SET NULL` above
-- looks up when an app is removed, without a scan of every post. Partial:
-- nearly every post is written in Theta itself, so this stays tiny.
CREATE INDEX IF NOT EXISTS posts_via_app_id_idx ON posts (via_app_id)
  WHERE via_app_id IS NOT NULL;--> statement-breakpoint

CREATE TABLE IF NOT EXISTS app_cards (
  id          bigint PRIMARY KEY DEFAULT gen_public_id('app_cards'::regclass),
  app_id      bigint NOT NULL,
  external_id text NOT NULL,
  post_id     bigint NOT NULL,
  card        jsonb NOT NULL,
  version     integer NOT NULL DEFAULT 1,
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT app_cards_app_id_fkey FOREIGN KEY (app_id)
    REFERENCES connected_apps(id) ON DELETE CASCADE,
  CONSTRAINT app_cards_post_id_fkey FOREIGN KEY (post_id)
    REFERENCES posts(id) ON DELETE CASCADE
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS app_cards_post_id_key ON app_cards (post_id);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS app_cards_app_id_external_id_key
  ON app_cards (app_id, external_id);--> statement-breakpoint

-- Inbound event dedupe (contracts §1): a redelivered id is a 200 with no effect.
CREATE TABLE IF NOT EXISTS processed_events (
  source      text NOT NULL,
  event_id    text NOT NULL,
  received_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT processed_events_pkey PRIMARY KEY (source, event_id)
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS processed_events_received_at_idx ON processed_events (received_at);--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 4. RLS
-- ---------------------------------------------------------------------------
-- THE REGISTRY (apps, where they are installed, providers, group rules) is
-- configuration, read by flows that have no viewer yet or an anonymous one —
-- the OIDC client lookup, a group's join requirement on its public page — so
-- reads are open. Writes are platform admins only; interop-admin runs on the
-- owner connection. The secrets in these rows are a hash or ciphertext, and
-- keeping them out of responses is the serializer's job (the column-secrecy
-- argument of src/data/README.md, `user_profiles`).
DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['connected_apps', 'connected_app_groups',
                           'verification_providers', 'group_verification_rules']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_select', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR SELECT USING (true)', t || '_select', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_write', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR ALL USING (app_is_platform_admin()) '
                   'WITH CHECK (app_is_platform_admin())', t || '_write', t);
  END LOOP;
END $$;--> statement-breakpoint

-- A person's consents: theirs to read, grant and revoke. The app itself — the
-- App API runs as the app's bot account — may READ the consents granted to it,
-- because `author.type = "user"` must check one before posting as somebody.
ALTER TABLE connected_app_consents ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE connected_app_consents FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS connected_app_consents_own ON connected_app_consents;--> statement-breakpoint
CREATE POLICY connected_app_consents_own ON connected_app_consents FOR ALL
  USING (user_id = app_current_user_id())
  WITH CHECK (user_id = app_current_user_id());--> statement-breakpoint
DROP POLICY IF EXISTS connected_app_consents_app_select ON connected_app_consents;--> statement-breakpoint
CREATE POLICY connected_app_consents_app_select ON connected_app_consents FOR SELECT
  USING (EXISTS (SELECT 1 FROM connected_apps a
                  WHERE a.id = connected_app_consents.app_id
                    AND a.bot_user_id = app_current_user_id()));--> statement-breakpoint

-- A person's verifications carry an external provider's claims about them
-- (member number, e-mail, positions held). Their own, and nobody else's.
-- Badges shown to OTHER viewers and webhook-driven updates (no viewer) need
-- their own narrow path — see the README.
ALTER TABLE user_verifications ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE user_verifications FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS user_verifications_own ON user_verifications;--> statement-breakpoint
CREATE POLICY user_verifications_own ON user_verifications FOR ALL
  USING (user_id = app_current_user_id())
  WITH CHECK (user_id = app_current_user_id());--> statement-breakpoint

-- A card is part of its post: the same rule as `polls` (0003 + 0081).
ALTER TABLE app_cards ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE app_cards FORCE ROW LEVEL SECURITY;--> statement-breakpoint
DROP POLICY IF EXISTS app_cards_all ON app_cards;--> statement-breakpoint
CREATE POLICY app_cards_all ON app_cards FOR ALL
  USING (app_can_see_post(post_id))
  WITH CHECK (app_can_see_post(post_id));--> statement-breakpoint
DROP POLICY IF EXISTS app_cards_public_select ON app_cards;--> statement-breakpoint
CREATE POLICY app_cards_public_select ON app_cards FOR SELECT
  USING (app_is_public_post(post_id));
-- `oidc_payloads` and `processed_events` have NO RLS, on purpose: both are
-- reached before there is any viewer (a token request, an inbound webhook) and
-- are keyed by values a caller cannot guess — the same shape as `sessions`.
