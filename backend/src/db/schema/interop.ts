import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { publicPk, ts, nowDefault } from "./_shared.ts";
import { groups } from "./groups.ts";
import { posts } from "./posts.ts";
import { users } from "./users.ts";

/**
 * INTEROP — connected apps, Theta as an OIDC provider, external verification
 * and native action cards (drizzle/0113). Generic: nothing here knows about any
 * one organisation; which apps and providers exist is configuration, written by
 * `tools/interop-admin.ts`. Behind `THETA_INTEROP` (src/modules/interop/flag.ts).
 *
 * Every constraint carries the name the hand-written migration gave it, spelled
 * out here so the recorded state matches the database (backend/README.md,
 * "There are three descriptions of this database"). The RLS decision for each
 * table is in src/modules/interop/README.md.
 */

/**
 * A third-party app that may sign people in with Theta (it is an OIDC client),
 * call the App API with a client-credentials token, and receive Theta's
 * webhooks. `client_secret_hash` is a verifier only (modules/interop/secrets.ts
 * `verifyClientSecret`); `webhook_secret_enc` is encrypted, because Theta has
 * to sign with it. `bot_user_id` is the `users.is_bot` account a post "by the
 * app" is written as.
 */
export const connectedApps = pgTable(
  "connected_apps",
  {
    id: publicPk("connected_apps"),
    slug: text().notNull(),
    name: text().notNull(),
    description: text(),
    logoUrl: text(),
    clientId: text().notNull(),
    clientSecretHash: text().notNull(),
    redirectUris: text().array().notNull().default(sql`'{}'`),
    postLogoutRedirectUris: text().array().notNull().default(sql`'{}'`),
    webhookUrl: text(),
    webhookSecretEnc: text(),
    botUserId: bigint({ mode: "number" }),
    createdAt: ts().notNull().default(nowDefault),
    /**
     * Set by `interop-admin disable app`, cleared by `enable` (drizzle/0117).
     * NULL is enabled. A disabled app stops talking to the world — unknown
     * to OIDC, no App API, no card buttons, no webhooks — and keeps
     * everything else.
     */
    disabledAt: ts(),
  },
  (t) => [
    uniqueIndex("connected_apps_slug_key").on(t.slug),
    uniqueIndex("connected_apps_client_id_key").on(t.clientId),
    foreignKey({
      name: "connected_apps_bot_user_id_fkey",
      columns: [t.botUserId],
      foreignColumns: [users.id],
    }).onDelete("set null"),
  ],
);

/** Where an app is installed. The App API may touch these groups and no others. */
export const connectedAppGroups = pgTable(
  "connected_app_groups",
  {
    appId: bigint({ mode: "number" }).notNull(),
    groupId: bigint({ mode: "number" }).notNull(),
    installedAt: ts().notNull().default(nowDefault),
  },
  (t) => [
    primaryKey({ name: "connected_app_groups_pkey", columns: [t.appId, t.groupId] }),
    foreignKey({
      name: "connected_app_groups_app_id_fkey",
      columns: [t.appId],
      foreignColumns: [connectedApps.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "connected_app_groups_group_id_fkey",
      columns: [t.groupId],
      foreignColumns: [groups.id],
    }).onDelete("cascade"),
    index("connected_app_groups_group_id_idx").on(t.groupId),
  ],
);

/**
 * A person's remembered "yes" to an app on the consent page (`/forbind/[uid]`).
 * Revoking keeps the row with `revoked_at` set, so the history of a grant is
 * not lost; a new consent clears it again.
 */
export const connectedAppConsents = pgTable(
  "connected_app_consents",
  {
    userId: bigint({ mode: "number" }).notNull(),
    appId: bigint({ mode: "number" }).notNull(),
    scopes: text().array().notNull().default(sql`'{}'`),
    grantedAt: ts().notNull().default(nowDefault),
    revokedAt: ts(),
  },
  (t) => [
    primaryKey({ name: "connected_app_consents_pkey", columns: [t.userId, t.appId] }),
    foreignKey({
      name: "connected_app_consents_user_id_fkey",
      columns: [t.userId],
      foreignColumns: [users.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "connected_app_consents_app_id_fkey",
      columns: [t.appId],
      foreignColumns: [connectedApps.id],
    }).onDelete("cascade"),
    index("connected_app_consents_app_id_idx").on(t.appId),
  ],
);

/**
 * The `oidc-provider` adapter's store: one row per (model type, id) — sessions,
 * interactions, authorization codes, access tokens, grants. `payload` is the
 * library's own object, opaque to us; the other columns are the lookups its
 * adapter interface needs (`findByUid`, `findByUserCode`, `revokeByGrantId`)
 * and the expiry sweep.
 */
export const oidcPayloads = pgTable(
  "oidc_payloads",
  {
    id: text().notNull(),
    type: text().notNull(),
    payload: jsonb().$type<Record<string, unknown>>().notNull(),
    grantId: text(),
    userCode: text(),
    uid: text(),
    expiresAt: ts(),
    consumedAt: ts(),
  },
  (t) => [
    primaryKey({ name: "oidc_payloads_pkey", columns: [t.type, t.id] }),
    index("oidc_payloads_grant_id_idx").on(t.grantId),
    index("oidc_payloads_user_code_idx").on(t.userCode),
    index("oidc_payloads_uid_idx").on(t.uid),
    index("oidc_payloads_expires_at_idx").on(t.expiresAt),
  ],
);

/**
 * An external identity provider whose claims can verify a Theta user — "this
 * person is a member of X". Theta is the OIDC CLIENT here, so the client
 * secret has to come back out (`client_secret_enc`, encrypted). `scopes` is
 * the space-separated OAuth scope string sent to the provider; `badge_claim`
 * names the claim shown as a badge next to a verified person's name.
 */
export const verificationProviders = pgTable(
  "verification_providers",
  {
    id: publicPk("verification_providers"),
    slug: text().notNull(),
    name: text().notNull(),
    shortName: text().notNull(),
    issuer: text().notNull(),
    clientId: text().notNull(),
    clientSecretEnc: text().notNull(),
    scopes: text().notNull(),
    badgeClaim: text(),
    verifyLabel: text().notNull(),
    signupLabel: text(),
    webhookSecretEnc: text(),
    createdAt: ts().notNull().default(nowDefault),
    /**
     * Set by `interop-admin disable provider`, cleared by `enable`
     * (drizzle/0117). NULL is enabled. A disabled provider starts no
     * verification and is not heard from; what Theta already knows through it
     * stays as it is.
     */
    disabledAt: ts(),
  },
  (t) => [uniqueIndex("verification_providers_slug_key").on(t.slug)],
);

/**
 * A Theta user's verification with a provider: the provider's subject and the
 * claims from its latest update (callback or webhook). A revoked verification
 * keeps its row with `revoked_at` set; only rows with `revoked_at IS NULL`
 * count. One external subject maps to at most one Theta user per provider.
 */
export const userVerifications = pgTable(
  "user_verifications",
  {
    userId: bigint({ mode: "number" }).notNull(),
    providerId: bigint({ mode: "number" }).notNull(),
    externalSub: text().notNull(),
    claims: jsonb().$type<Record<string, unknown>>().notNull().default(sql`'{}'::jsonb`),
    verifiedAt: ts().notNull().default(nowDefault),
    updatedAt: ts().notNull().default(nowDefault),
    revokedAt: ts(),
    /**
     * When the stored claims were true: the applied event's `time`, or the
     * callback's moment (drizzle/0115). An older event is dropped.
     */
    claimsAt: ts(),
  },
  (t) => [
    primaryKey({ name: "user_verifications_pkey", columns: [t.userId, t.providerId] }),
    foreignKey({
      name: "user_verifications_user_id_fkey",
      columns: [t.userId],
      foreignColumns: [users.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "user_verifications_provider_id_fkey",
      columns: [t.providerId],
      foreignColumns: [verificationProviders.id],
    }).onDelete("cascade"),
    uniqueIndex("user_verifications_provider_id_external_sub_key").on(t.providerId, t.externalSub),
  ],
);

/**
 * A group's rule over a provider's claims. `require`: joining needs a matching
 * verification. `auto_join`: a matching verification joins the person
 * (`memberships.source = 'verification'`). `claim_path` is a dot path into the
 * claims; the claim must equal `equals` (JSON equality). One rule per
 * (group, provider, kind, claim path) — what makes `interop-admin` an upsert.
 */
export const groupVerificationRules = pgTable(
  "group_verification_rules",
  {
    id: publicPk("group_verification_rules"),
    groupId: bigint({ mode: "number" }).notNull(),
    providerId: bigint({ mode: "number" }).notNull(),
    kind: text().$type<"require" | "auto_join">().notNull(),
    claimPath: text().notNull(),
    equals: jsonb().$type<unknown>().notNull(),
  },
  (t) => [
    foreignKey({
      name: "group_verification_rules_group_id_fkey",
      columns: [t.groupId],
      foreignColumns: [groups.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "group_verification_rules_provider_id_fkey",
      columns: [t.providerId],
      foreignColumns: [verificationProviders.id],
    }).onDelete("cascade"),
    check("group_verification_rules_kind_check", sql`${t.kind} IN ('require', 'auto_join')`),
    uniqueIndex("group_verification_rules_group_provider_kind_path_key").on(
      t.groupId,
      t.providerId,
      t.kind,
      t.claimPath,
    ),
    index("group_verification_rules_provider_id_idx").on(t.providerId),
  ],
);

/**
 * A native action card (`theta.card/v1`) an app attached to one post. The app
 * addresses it by its own `external_id`; `version` is the optimistic lock a
 * card update is checked against.
 */
export const appCards = pgTable(
  "app_cards",
  {
    id: publicPk("app_cards"),
    appId: bigint({ mode: "number" }).notNull(),
    externalId: text().notNull(),
    postId: bigint({ mode: "number" }).notNull(),
    card: jsonb().$type<Record<string, unknown>>().notNull(),
    version: integer().notNull().default(1),
    updatedAt: ts().notNull().default(nowDefault),
  },
  (t) => [
    foreignKey({
      name: "app_cards_app_id_fkey",
      columns: [t.appId],
      foreignColumns: [connectedApps.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "app_cards_post_id_fkey",
      columns: [t.postId],
      foreignColumns: [posts.id],
    }).onDelete("cascade"),
    uniqueIndex("app_cards_post_id_key").on(t.postId),
    uniqueIndex("app_cards_app_id_external_id_key").on(t.appId, t.externalId),
  ],
);

/**
 * Inbound signed events already handled, keyed by (source, CloudEvents id):
 * a redelivery is answered 200 and does nothing (contracts §1).
 */
export const processedEvents = pgTable(
  "processed_events",
  {
    source: text().notNull(),
    eventId: text().notNull(),
    receivedAt: ts().notNull().default(nowDefault),
  },
  (t) => [
    primaryKey({ name: "processed_events_pkey", columns: [t.source, t.eventId] }),
    index("processed_events_received_at_idx").on(t.receivedAt),
  ],
);

/**
 * Which post an App API request's `externalId` made (drizzle/0116): the key
 * `POST /api/v1/app/posts` is idempotent on (contracts §4). No RLS, like
 * `processed_events` — see the migration.
 */
export const appPosts = pgTable(
  "app_posts",
  {
    appId: bigint({ mode: "number" }).notNull(),
    externalId: text().notNull(),
    postId: bigint({ mode: "number" }).notNull(),
    createdAt: ts().notNull().default(nowDefault),
  },
  (t) => [
    primaryKey({ name: "app_posts_pkey", columns: [t.appId, t.externalId] }),
    foreignKey({
      name: "app_posts_app_id_fkey",
      columns: [t.appId],
      foreignColumns: [connectedApps.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "app_posts_post_id_fkey",
      columns: [t.postId],
      foreignColumns: [posts.id],
    }).onDelete("cascade"),
    index("app_posts_post_id_idx").on(t.postId),
  ],
);
