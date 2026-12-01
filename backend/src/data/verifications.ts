import { and, asc, eq, inArray, isNull, lte, or, sql } from "drizzle-orm";
import {
  groupVerificationRules,
  groups,
  memberships,
  processedEvents,
  userVerifications,
  verificationProviders,
} from "../db/schema/index.ts";
import type { DataContext } from "./context.ts";

/**
 * ============================================================================
 * EXTERNAL VERIFICATION — a person's verifications, the group rules over them,
 * and the memberships those rules make (contracts §6)
 * ============================================================================
 *
 * `user_verifications` is own-rows only (drizzle/0113). Everything here that
 * touches it as a plain query therefore runs as the person (`ctx.viewer` is
 * the user) — the callback, `GET/DELETE /me/verifications`, the rules run.
 * The three reads past that policy are the SECURITY DEFINER functions of
 * drizzle/0114, each returning only what its flow needs:
 *
 *   - `verificationUserForSub`  — which user an inbound event's subject is;
 *   - `claimVerificationSub`    — free another user's REVOKED row for a subject;
 *   - `verificationBadges`      — the badge string, for other viewers.
 *
 * The registry tables (`verification_providers`, `group_verification_rules`)
 * are readable by everyone; their secret columns never leave this layer
 * through the `*Public` shapes below.
 */

export type RuleKind = "require" | "auto_join";

export interface ProviderPublicRow {
  id: number;
  slug: string;
  name: string;
  shortName: string;
  verifyLabel: string;
  signupLabel: string | null;
}

const providerPublicColumns = {
  id: verificationProviders.id,
  slug: verificationProviders.slug,
  name: verificationProviders.name,
  shortName: verificationProviders.shortName,
  verifyLabel: verificationProviders.verifyLabel,
  signupLabel: verificationProviders.signupLabel,
};

/**
 * Every configured provider, by name. `enabledOnly` for the list a person
 * starts a verification from: a disabled provider starts none, so it is not
 * offered. Everything else — a group's join requirement, the badges, the
 * consent page's scope label — keeps disabled ones, because what Theta
 * already knows through a disabled provider stays in force; dropping it there
 * would quietly open a group that requires it.
 */
export async function listProviders(
  ctx: DataContext,
  opts: { enabledOnly?: boolean } = {},
): Promise<ProviderPublicRow[]> {
  return ctx.tx
    .select(providerPublicColumns)
    .from(verificationProviders)
    .where(opts.enabledOnly ? isNull(verificationProviders.disabledAt) : undefined)
    .orderBy(asc(verificationProviders.name), asc(verificationProviders.slug));
}

export interface RuleRow {
  groupId: number;
  providerId: number;
  kind: RuleKind;
  claimPath: string;
  equals: unknown;
}

const ruleColumns = {
  groupId: groupVerificationRules.groupId,
  providerId: groupVerificationRules.providerId,
  kind: groupVerificationRules.kind,
  claimPath: groupVerificationRules.claimPath,
  equals: groupVerificationRules.equals,
};

/**
 * Every rule of these groups, live groups only. Ordered so the first `require`
 * rule of a group is stable — it names the provider a join requirement shows.
 */
export async function rulesForGroups(ctx: DataContext, groupIds: number[]): Promise<RuleRow[]> {
  if (groupIds.length === 0) return [];
  return ctx.tx
    .select(ruleColumns)
    .from(groupVerificationRules)
    .innerJoin(groups, eq(groups.id, groupVerificationRules.groupId))
    .where(and(inArray(groupVerificationRules.groupId, groupIds), isNull(groups.deletedAt)))
    .orderBy(asc(groupVerificationRules.groupId), asc(groupVerificationRules.id));
}

/**
 * The groups the rules may have to act on for one person: those with an
 * `auto_join` rule over a provider they hold a verification with, and those
 * they are already in by verification (which the rules may have to take away).
 * Live groups only.
 */
export async function candidateGroupIds(
  ctx: DataContext,
  userId: number,
  providerIds: number[],
): Promise<number[]> {
  const viaVerification = ctx.tx
    .select({ groupId: memberships.groupId })
    .from(memberships)
    .where(and(eq(memberships.userId, userId), eq(memberships.source, "verification")));
  const rows = await ctx.tx
    .selectDistinct({ groupId: groupVerificationRules.groupId })
    .from(groupVerificationRules)
    .innerJoin(groups, eq(groups.id, groupVerificationRules.groupId))
    .where(
      and(
        isNull(groups.deletedAt),
        or(
          providerIds.length > 0
            ? and(
                eq(groupVerificationRules.kind, "auto_join"),
                inArray(groupVerificationRules.providerId, providerIds),
              )
            : sql`false`,
          inArray(groupVerificationRules.groupId, viaVerification),
        ),
      ),
    );
  return rows.map((r) => r.groupId);
}

/** The person's providers with a rule in these groups: badge display is scoped to them. */
export async function providersWithRulesIn(
  ctx: DataContext,
  groupIds: number[],
): Promise<{ groupId: number; providerId: number }[]> {
  if (groupIds.length === 0) return [];
  return ctx.tx
    .selectDistinct({
      groupId: groupVerificationRules.groupId,
      providerId: groupVerificationRules.providerId,
    })
    .from(groupVerificationRules)
    .where(inArray(groupVerificationRules.groupId, groupIds));
}

export interface OwnVerificationRow {
  providerId: number;
  providerSlug: string;
  providerName: string;
  providerShortName: string;
  badgeClaim: string | null;
  externalSub: string;
  claims: Record<string, unknown>;
  verifiedAt: Date;
}

/** The viewer's LIVE verifications. Own rows: `ctx.viewer` must be `userId`. */
export async function ownActiveVerifications(
  ctx: DataContext,
  userId: number,
): Promise<OwnVerificationRow[]> {
  return ctx.tx
    .select({
      providerId: userVerifications.providerId,
      providerSlug: verificationProviders.slug,
      providerName: verificationProviders.name,
      providerShortName: verificationProviders.shortName,
      badgeClaim: verificationProviders.badgeClaim,
      externalSub: userVerifications.externalSub,
      claims: userVerifications.claims,
      verifiedAt: userVerifications.verifiedAt,
    })
    .from(userVerifications)
    .innerJoin(verificationProviders, eq(verificationProviders.id, userVerifications.providerId))
    .where(and(eq(userVerifications.userId, userId), isNull(userVerifications.revokedAt)))
    .orderBy(asc(verificationProviders.name));
}

/**
 * False when another user's LIVE verification holds this external subject.
 * Otherwise frees other users' REVOKED rows for it (drizzle/0114) so the
 * viewer's own row can take it.
 */
export async function claimVerificationSub(
  ctx: DataContext,
  providerId: number,
  externalSub: string,
): Promise<boolean> {
  const rows = await ctx.tx.execute<{ ok: boolean }>(
    sql`SELECT app_claim_verification_sub(${providerId}, ${externalSub}) AS ok`,
  );
  return rows[0]?.ok === true;
}

/**
 * The viewer's verification with a provider, created or refreshed: the
 * subject and claims from the provider's latest word, `verified_at` now, and
 * live again if it had been revoked.
 */
export async function upsertOwnVerification(
  ctx: DataContext,
  input: { userId: number; providerId: number; externalSub: string; claims: Record<string, unknown> },
): Promise<void> {
  // The provider answered just now, so its claims are true as of now.
  const now = new Date();
  await ctx.tx
    .insert(userVerifications)
    .values({ ...input, verifiedAt: now, updatedAt: now, claimsAt: now })
    .onConflictDoUpdate({
      target: [userVerifications.userId, userVerifications.providerId],
      set: {
        externalSub: input.externalSub,
        claims: input.claims,
        verifiedAt: now,
        updatedAt: now,
        claimsAt: now,
        revokedAt: null,
      },
    });
}

/**
 * New claims for a LIVE verification from an inbound event stated at `at`.
 * False when there is none, or when the stored claims are NEWER than `at` —
 * an out-of-order delivery (drizzle/0115), which must not undo a later word.
 */
export async function updateOwnVerificationClaims(
  ctx: DataContext,
  userId: number,
  providerId: number,
  claims: Record<string, unknown>,
  at: Date,
): Promise<boolean> {
  const rows = await ctx.tx
    .update(userVerifications)
    .set({ claims, claimsAt: at, updatedAt: new Date() })
    .where(
      and(
        eq(userVerifications.userId, userId),
        eq(userVerifications.providerId, providerId),
        isNull(userVerifications.revokedAt),
        or(isNull(userVerifications.claimsAt), lte(userVerifications.claimsAt, at)),
      ),
    )
    .returning({ userId: userVerifications.userId });
  return rows.length > 0;
}

/** Revoke the viewer's live verification. False when there was none. */
export async function revokeOwnVerification(
  ctx: DataContext,
  userId: number,
  providerId: number,
): Promise<boolean> {
  const rows = await ctx.tx
    .update(userVerifications)
    .set({ revokedAt: new Date(), updatedAt: new Date() })
    .where(
      and(
        eq(userVerifications.userId, userId),
        eq(userVerifications.providerId, providerId),
        isNull(userVerifications.revokedAt),
      ),
    )
    .returning({ userId: userVerifications.userId });
  return rows.length > 0;
}

/** Which user an inbound event's subject is — the LIVE verification only (drizzle/0114). */
export async function verificationUserForSub(
  ctx: DataContext,
  providerId: number,
  externalSub: string,
): Promise<number | null> {
  const rows = await ctx.tx.execute<{ user_id: string | number | null }>(
    sql`SELECT app_verification_user_for_sub(${providerId}, ${externalSub}) AS user_id`,
  );
  const id = rows[0]?.user_id;
  return id == null ? null : Number(id);
}

/** The display badge of each live verification of these users (drizzle/0114). */
export async function verificationBadges(
  ctx: DataContext,
  userIds: number[],
): Promise<{ userId: number; providerId: number; badge: string }[]> {
  const ids = [...new Set(userIds)];
  if (ids.length === 0) return [];
  const rows = await ctx.tx.execute<{ user_id: string; provider_id: string; badge: string }>(
    sql`SELECT user_id, provider_id, badge FROM app_verification_badges(${`{${ids.join(",")}}`}::bigint[])`,
  );
  return rows.map((r) => ({
    userId: Number(r.user_id),
    providerId: Number(r.provider_id),
    badge: r.badge,
  }));
}

export interface OwnMembershipRow {
  id: number;
  groupId: number;
  status: "active" | "pending" | "banned" | "invited" | "expelled";
  role: "member" | "moderator" | "admin";
  source: "verification" | null;
  /** A suspension that has not run out, as `groupsRepo.MembershipRow` has it. */
  suspendedUntil: Date | null;
  suspensionReason: string | null;
}

/** The person's own membership rows in these groups, whatever their status. */
export async function ownMembershipsIn(
  ctx: DataContext,
  userId: number,
  groupIds: number[],
): Promise<OwnMembershipRow[]> {
  if (groupIds.length === 0) return [];
  const rows = await ctx.tx
    .select({
      id: memberships.id,
      groupId: memberships.groupId,
      status: memberships.status,
      role: memberships.role,
      source: memberships.source,
      suspendedUntil: sql<Date | null>`CASE WHEN ${memberships.suspendedUntil} > now() THEN ${memberships.suspendedUntil} END`.mapWith(
        memberships.suspendedUntil,
      ),
      suspensionReason: sql<string | null>`CASE WHEN ${memberships.suspendedUntil} > now() THEN ${memberships.suspensionReason} END`,
    })
    .from(memberships)
    .where(and(eq(memberships.userId, userId), inArray(memberships.groupId, groupIds)));
  return rows as OwnMembershipRow[];
}

/**
 * An active plain membership the rules made (`source = 'verification'`).
 * `null` when a row for (user, group) appeared since the rules read: two runs
 * for one person at once (the callback and the provider's event for the same
 * sign-up race in the demo). The other run made it; this one changes nothing.
 */
export async function insertVerificationMembership(
  ctx: DataContext,
  userId: number,
  groupId: number,
): Promise<number | null> {
  const rows = await ctx.tx
    .insert(memberships)
    .values({
      userId,
      groupId,
      status: "active",
      role: "member",
      joinedAt: new Date(),
      source: "verification",
    })
    .onConflictDoNothing({ target: [memberships.userId, memberships.groupId] })
    .returning({ id: memberships.id });
  return rows[0]?.id ?? null;
}

/**
 * A pending application the rules now admit: active, joined now, and the
 * rules' to take away again.
 */
export async function admitPendingByVerification(
  ctx: DataContext,
  membershipId: number,
): Promise<boolean> {
  const rows = await ctx.tx
    .update(memberships)
    .set({ status: "active", joinedAt: new Date(), source: "verification" })
    .where(and(eq(memberships.id, membershipId), eq(memberships.status, "pending")))
    .returning({ id: memberships.id });
  return rows.length > 0;
}

/**
 * The groups the person is in BY VERIFICATION with each provider: active
 * memberships with `source = 'verification'` in groups with an `auto_join`
 * rule over that provider.
 */
export async function autoJoinedGroups(
  ctx: DataContext,
  userId: number,
): Promise<{ providerId: number; groupId: number; groupName: string }[]> {
  return ctx.tx
    .selectDistinct({
      providerId: groupVerificationRules.providerId,
      groupId: groups.id,
      groupName: groups.name,
    })
    .from(memberships)
    .innerJoin(groups, eq(groups.id, memberships.groupId))
    .innerJoin(
      groupVerificationRules,
      and(
        eq(groupVerificationRules.groupId, memberships.groupId),
        eq(groupVerificationRules.kind, "auto_join"),
      ),
    )
    .where(
      and(
        eq(memberships.userId, userId),
        eq(memberships.status, "active"),
        eq(memberships.source, "verification"),
        isNull(groups.deletedAt),
      ),
    )
    .orderBy(asc(groups.name));
}

/**
 * Forget inbound event ids received before `before`, `limit` at a time —
 * `runPurgeExpiredDataJob`. A row only matters while a redelivery could still
 * pass the signature check, and that refuses anything signed more than
 * `SIGNATURE_TOLERANCE_SECONDS` ago, so the caller's cutoff is far past it.
 * Uses `processed_events_received_at_idx`.
 */
export async function deleteProcessedEventsForJob(
  ctx: DataContext,
  before: Date,
  limit: number,
): Promise<number> {
  const rows = await ctx.tx.execute(sql`
    DELETE FROM processed_events
     WHERE (source, event_id) IN (
       SELECT source, event_id FROM processed_events
        WHERE received_at < ${before.toISOString()}::timestamptz
        LIMIT ${limit})
    RETURNING 1`);
  return rows.length;
}

/**
 * Record an inbound event as handled, in the transaction that handles it.
 * False when (source, id) was already there: a redelivery, which must do
 * nothing (contracts §1). A failure later in the transaction rolls this back
 * too, so the sender's retry is processed rather than swallowed.
 */
export async function markEventProcessed(
  ctx: DataContext,
  source: string,
  eventId: string,
): Promise<boolean> {
  const rows = await ctx.tx
    .insert(processedEvents)
    .values({ source, eventId })
    .onConflictDoNothing()
    .returning({ eventId: processedEvents.eventId });
  return rows.length > 0;
}
