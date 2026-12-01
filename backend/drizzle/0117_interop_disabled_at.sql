-- ===========================================================================
-- INTEROP: SWITCHING AN APP OR A PROVIDER OFF WITHOUT FORGETTING IT
-- ===========================================================================
--
-- `interop-admin disable app|provider <slug>` sets this, `enable` clears it
-- (src/modules/interop/admin.ts). NULL means enabled. A disabled app is an
-- unknown OIDC client, its App API tokens are refused, its card buttons are
-- gone and nothing more is sent to its webhook; a disabled provider starts no
-- verification and is not heard from. Nothing it left behind — consents,
-- cards, posts, verifications, rules, memberships — is touched, so enabling
-- it again restores everything as it was (src/modules/interop/README.md).
--
-- Expand-only: two nullable columns that the previous build never reads, so
-- it is safe for the rolling deploy (AGENTS.md rule 4).
ALTER TABLE connected_apps ADD COLUMN IF NOT EXISTS disabled_at timestamptz;--> statement-breakpoint
ALTER TABLE verification_providers ADD COLUMN IF NOT EXISTS disabled_at timestamptz;
