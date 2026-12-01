import { and, eq, gt, isNull, or, sql, type SQL } from "drizzle-orm";
import {
  connectedAppConsents,
  oidcPayloads,
  userVerifications,
  verificationProviders,
} from "../db/schema/index.ts";
import type { DataContext } from "./context.ts";

/**
 * ============================================================================
 * THETA AS AN OIDC PROVIDER — the provider's store, consents, verified claims
 * ============================================================================
 *
 * What `src/modules/interop/oidc/` reads and writes. RLS per table is in
 * src/modules/interop/README.md:
 *
 *  - `oidc_payloads` has NO RLS: oidc-provider reaches it before there is any
 *    viewer (a token request, a userinfo call) and every key is a value nobody
 *    can guess — the shape of `sessions`. Callers run it as ANONYMOUS.
 *  - `connected_app_consents` and `user_verifications` are OWN ROWS: the
 *    callers run as the person (`withData({ id: userId })`), which the
 *    provider can do because the person is the authenticated subject of the
 *    session, code or token in hand.
 */

// --- oidc-provider's adapter store -------------------------------------------

export interface OidcPayloadRow {
  payload: Record<string, unknown>;
  consumedAt: Date | null;
}

export interface OidcPayloadInput {
  type: string;
  id: string;
  payload: Record<string, unknown>;
  grantId: string | null;
  userCode: string | null;
  uid: string | null;
  expiresAt: Date | null;
}

/** Insert or replace one model instance. A re-save is a fresh, unconsumed row. */
export async function upsertOidcPayload(ctx: DataContext, input: OidcPayloadInput): Promise<void> {
  const { type: _type, id: _id, ...changes } = input;
  await ctx.tx
    .insert(oidcPayloads)
    .values(input)
    .onConflictDoUpdate({
      target: [oidcPayloads.type, oidcPayloads.id],
      set: { ...changes, consumedAt: null },
    });
}

/** Unexpired rows only — an expired one is as good as absent to the provider. */
async function findOne(ctx: DataContext, type: string, where: SQL | undefined): Promise<OidcPayloadRow | null> {
  const rows = await ctx.tx
    .select({ payload: oidcPayloads.payload, consumedAt: oidcPayloads.consumedAt })
    .from(oidcPayloads)
    .where(
      and(
        eq(oidcPayloads.type, type),
        where,
        or(isNull(oidcPayloads.expiresAt), gt(oidcPayloads.expiresAt, sql`now()`)),
      ),
    )
    .limit(1);
  return rows[0] ?? null;
}

export function findOidcPayload(ctx: DataContext, type: string, id: string) {
  return findOne(ctx, type, eq(oidcPayloads.id, id));
}

export function findOidcPayloadByUid(ctx: DataContext, type: string, uid: string) {
  return findOne(ctx, type, eq(oidcPayloads.uid, uid));
}

export function findOidcPayloadByUserCode(ctx: DataContext, type: string, userCode: string) {
  return findOne(ctx, type, eq(oidcPayloads.userCode, userCode));
}

export async function consumeOidcPayload(ctx: DataContext, type: string, id: string): Promise<void> {
  await ctx.tx
    .update(oidcPayloads)
    .set({ consumedAt: sql`now()` })
    .where(and(eq(oidcPayloads.type, type), eq(oidcPayloads.id, id)));
}

export async function destroyOidcPayload(ctx: DataContext, type: string, id: string): Promise<void> {
  await ctx.tx
    .delete(oidcPayloads)
    .where(and(eq(oidcPayloads.type, type), eq(oidcPayloads.id, id)));
}

/**
 * The rows of ONE model type issued under a grant. Per type, not across them:
 * oidc-provider calls this once per token model it revokes (AccessToken,
 * AuthorizationCode, …), and an Interaction row also carries its grant's id —
 * deleting across types took the interaction a sign-in was about to resume
 * with it (an account switch ends the old session, revoking its grants, and
 * then came back to "interaction session not found").
 */
export async function revokeOidcPayloadsByGrantId(
  ctx: DataContext,
  type: string,
  grantId: string,
): Promise<void> {
  await ctx.tx
    .delete(oidcPayloads)
    .where(and(eq(oidcPayloads.type, type), eq(oidcPayloads.grantId, grantId)));
}

// --- Consents ------------------------------------------------------------------

/** The person's standing "yes" to an app, or null when there is none or it was revoked. */
export async function findActiveConsent(
  ctx: DataContext,
  userId: number,
  appId: number,
): Promise<{ scopes: string[] } | null> {
  const rows = await ctx.tx
    .select({ scopes: connectedAppConsents.scopes })
    .from(connectedAppConsents)
    .where(
      and(
        eq(connectedAppConsents.userId, userId),
        eq(connectedAppConsents.appId, appId),
        isNull(connectedAppConsents.revokedAt),
      ),
    );
  return rows[0] ?? null;
}

/**
 * Record a "yes". `scopes` is the whole set now granted — the caller unions
 * it with what was granted before — and a revoked consent becomes live again.
 */
export async function upsertConsent(
  ctx: DataContext,
  userId: number,
  appId: number,
  scopes: string[],
): Promise<void> {
  await ctx.tx
    .insert(connectedAppConsents)
    .values({ userId, appId, scopes })
    .onConflictDoUpdate({
      target: [connectedAppConsents.userId, connectedAppConsents.appId],
      set: { scopes, grantedAt: sql`now()`, revokedAt: null },
    });
}

// --- Verified claims -------------------------------------------------------------

export interface ActiveVerification {
  providerSlug: string;
  verifiedAt: Date;
  claims: Record<string, unknown>;
}

/** The person's live (non-revoked) verifications, by provider slug. */
export async function activeVerifications(
  ctx: DataContext,
  userId: number,
): Promise<ActiveVerification[]> {
  return ctx.tx
    .select({
      providerSlug: verificationProviders.slug,
      verifiedAt: userVerifications.verifiedAt,
      claims: userVerifications.claims,
    })
    .from(userVerifications)
    .innerJoin(verificationProviders, eq(verificationProviders.id, userVerifications.providerId))
    .where(and(eq(userVerifications.userId, userId), isNull(userVerifications.revokedAt)))
    .orderBy(verificationProviders.slug);
}
