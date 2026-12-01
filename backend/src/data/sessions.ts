import { and, desc, eq, gt, inArray, isNull, lt, ne, or, sql, type SQL } from "drizzle-orm";
import { sessions, users } from "../db/schema/index.ts";
import { type CursorPosition, timestampKey } from "../http/cursor.ts";
import type { DataContext } from "./context.ts";
import { USERS_ID, verificationMethodOf, type VerificationMethod } from "../db/verified.ts";
import type { UserRecord } from "./users.ts";

/**
 * Sessions. See src/data/README.md for why this file applies no visibility
 * predicate: the token hash IS the authentication, so filtering it by an
 * already-authenticated viewer would be circular.
 */

export interface NewSession {
  userId: number;
  tokenHash: string;
  expiresAt: Date;
  userAgent: string | null;
  ipAddress: string | null;
}

/**
 * WHO MAY HOLD A SESSION — ONE EXPRESSION, TWO STATEMENTS
 *
 * A soft-deleted or currently-suspended account MUST NOT authenticate, and
 * `findSessionUser` below has always said so. What it could not say is that
 * the same rule applies when a session is MINTED — and it did not: sign-in
 * looked the account up with `findLoginCandidate`, which filters `deleted_at`
 * only, so a suspended member got `201`, a live token, the `_t` cookie and the
 * whole `Me` document, and then `GET /me` answered `{"data": null}` because
 * THIS predicate refused the very row that 201 had just created.
 *
 * That is a capability that lies in the D11 sense — a 201 on `POST /sessions`
 * asserts an authenticated session — and in the browser it is worse than an
 * error: `next-app/middleware.ts` gates navigation on the presence of the `_t`
 * cookie alone, so the member is waved into an app where every call comes back
 * anonymous, bounced to `/login`, and loops with no error text anywhere.
 *
 * So the predicate is written ONCE, here, and both statements are built from
 * it: the INSERT that creates a session and the SELECT that resolves one. They
 * cannot drift into "similar", because they are the same expression — and the
 * INSERT is a `SELECT ... WHERE`, not a read the caller checks first, so the
 * rule is enforced by the statement rather than by a branch somebody
 * remembered to write (§0.2: an invariant a capability advertises needs a
 * constraint, not a read-then-insert).
 *
 * `active` is deliberately NOT part of it. An account that has not activated
 * yet is refused by the sign-in handler with its own sentence, and the
 * activation route has to be able to mint a session for exactly such an
 * account in the same transaction that activates it.
 *
 * NOTE ON THE RENDERED SQL: `${users.deletedAt}` renders as
 * `"users"."deleted_at"`, so every statement built from this fragment must
 * refer to the table as `users` — unaliased. `createSession` does.
 */
const CAN_HOLD_A_SESSION = sql`${users.deletedAt} IS NULL
  AND (${users.suspendedTill} IS NULL OR ${users.suspendedTill} < now())`;

/**
 * Mint a session row — or answer `null` when the account may not hold one.
 *
 * `null` is not an error condition to be logged and swallowed: it is the
 * refusal, and `startSession` (src/auth/session.ts) turns it into the one
 * `401` every path that signs somebody in answers. There is no path that
 * creates a `sessions` row without passing through this WHERE.
 */
export async function createSession(
  ctx: DataContext,
  input: NewSession,
): Promise<number | null> {
  const rows = await ctx.tx.execute<{ id: string | number }>(sql`
    INSERT INTO sessions
      (user_id, token_hash, expires_at, user_agent, ip_address, last_seen_at)
    SELECT ${input.userId}::bigint,
           ${input.tokenHash}::text,
           ${input.expiresAt.toISOString()}::timestamptz,
           ${input.userAgent}::text,
           ${input.ipAddress}::text,
           now()
      FROM users
     WHERE ${users.id} = ${input.userId}::bigint
       AND ${CAN_HOLD_A_SESSION}
    RETURNING id`);

  const id = (rows as unknown as { id: string | number }[])[0]?.id;
  return id == null ? null : Number(id);
}

/**
 * Resolve a cookie to its owner, or null. Rejects revoked, expired,
 * soft-deleted and currently-suspended accounts in one predicate so no caller
 * has to remember the list.
 */
export async function findSessionUser(
  ctx: DataContext,
  tokenHash: string,
): Promise<{
  sessionId: number;
  /** Drives the throttle in front of `touchSession` — see `resolveSession`. */
  sessionLastSeenAt: Date | null;
  /**
   * `users.last_seen_at` — the ACCOUNT's activity, not this device's. Drives
   * the second, shorter throttle in `resolveSession`. Selected here so the
   * read path can decide whether to stamp it without a second query.
   */
  userLastSeenAt: Date | null;
  /**
   * How the account is verified, or null (OSO-1577). Selected here so the
   * write gate in `defineRoute` costs no query of its own.
   */
  verification: VerificationMethod | null;
  user: UserRecord;
} | null> {
  const rows = await ctx.tx
    .select({
      sessionId: sessions.id,
      sessionLastSeenAt: sessions.lastSeenAt,
      userLastSeenAt: users.lastSeenAt,
      verification: verificationMethodOf(USERS_ID),
      id: users.id,
      name: users.name,
      firstName: users.firstName,
      lastName: users.lastName,
      email: users.email,
      active: users.active,
      admin: users.admin,
      moderator: users.moderator,
      avatarUploadId: users.avatarUploadId,
      suspendedTill: users.suspendedTill,
      locale: users.locale,
      theme: users.theme,
      textSize: users.textSize,
      boldText: users.boldText,
      highContrast: users.highContrast,
    })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(
      and(
        eq(sessions.tokenHash, tokenHash),
        isNull(sessions.revokedAt),
        gt(sessions.expiresAt, new Date()),
        // The SAME expression the INSERT above is built from — see
        // `CAN_HOLD_A_SESSION`. Not a second spelling of it.
        CAN_HOLD_A_SESSION,
      ),
    )
    .limit(1);

  const row = rows[0];
  if (!row) return null;
  const { sessionId, sessionLastSeenAt, userLastSeenAt, verification, ...user } = row;
  return { sessionId, sessionLastSeenAt, userLastSeenAt, verification, user };
}

export async function revokeSession(
  ctx: DataContext,
  tokenHash: string,
): Promise<void> {
  await ctx.tx
    .update(sessions)
    .set({ revokedAt: new Date() })
    .where(and(eq(sessions.tokenHash, tokenHash), isNull(sessions.revokedAt)));
}

/** Sign out everywhere. Used by a password change and by account deletion. */
export async function revokeAllSessions(
  ctx: DataContext,
  userId: number,
): Promise<void> {
  await ctx.tx
    .update(sessions)
    .set({ revokedAt: new Date() })
    .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)));
}

// /api/v1 — the session as a RESOURCE (spec §2.1)

/**
 * `sessions` HAS NO RLS POLICY, SO EVERY QUERY BELOW CARRIES `user_id` ITSELF
 * drizzle/0006 states the exemption and its reason: the row IS the
 * authentication, found by a token hash before there is a viewer to filter by,
 * so an `app.user_id` policy on it is circular.
 *
 * The consequence is the thing to hold on to: the database will NOT catch a
 * missing ownership predicate here the way it catches one on `posts`. Every
 * function in this section therefore takes `userId` and puts it in the WHERE —
 * not in the caller, and not after the read. `revokeSessionOwnedBy` is the
 * sharp end: "revoke the row if it is mine" is ONE statement whose zero-row
 * result is the 404, rather than a SELECT the route then checks, which is the
 * shape that loses a race against a concurrent revoke.
 */

export interface SessionRow {
  id: number;
  /**
   * The owner. Selected even though the WHERE already pins it, because the
   * route's `can.revoke` predicate is written against a ROW and a predicate
   * fed its own input is a predicate that cannot fail. If this filter is ever
   * dropped, `can.revoke` goes false and the test notices.
   */
  userId: number;
  createdAt: Date;
  /** Sort key at the column's own precision — see `listSessionsPage`. */
  createdAtKey: string;
  lastSeenAt: Date | null;
  expiresAt: Date;
  userAgent: string | null;
  ipAddress: string | null;
}

export interface SessionsPage {
  rows: SessionRow[];
  hasMore: boolean;
  last: { unpinned: boolean; key: string; id: number } | null;
}

/**
 * The viewer's own LIVE sessions, newest first.
 *
 * "Live" is the same predicate `findSessionUser` authenticates with — not
 * revoked, not expired — because a list that shows a session which can no
 * longer be used, next to a Revoke button, is a list that lies about what is
 * signed in.
 */
export async function listSessionsPage(
  ctx: DataContext,
  opts: { userId: number; limit: number; after: CursorPosition | null },
): Promise<SessionsPage> {
  const conditions: SQL[] = [
    eq(sessions.userId, opts.userId)!,
    isNull(sessions.revokedAt)!,
    gt(sessions.expiresAt, new Date())!,
  ];
  if (opts.after) {
    // DESC on both columns, so the keyset is `<`; one row-value comparison.
    conditions.push(
      sql`(${sessions.createdAt}, ${sessions.id}) < (${opts.after.key}::timestamptz, ${opts.after.id}::bigint)`,
    );
  }

  const fetch = opts.limit + 1;
  const rows = await ctx.tx
    .select({
      id: sessions.id,
      userId: sessions.userId,
      createdAt: sessions.createdAt,
      /**
       * THE SORT KEY, AS TEXT, AT THE COLUMN'S PRECISION.
       *
       * `created_at` is `timestamptz` (microseconds) and Drizzle hands back a
       * JS `Date` (milliseconds). A keyset bound rendered from that `Date`
       * truncates, and two sessions minted in the same millisecond — which is
       * exactly what a phone and a laptop signing in from one script do —
       * would land on a page boundary that skips one of them. `timestampKey`
       * in src/http/cursor.ts throws if a `Date` is ever handed to it, which
       * is what keeps this honest.
       */
      createdAtKey: sql<string>`${sessions.createdAt}::text`,
      lastSeenAt: sessions.lastSeenAt,
      expiresAt: sessions.expiresAt,
      userAgent: sessions.userAgent,
      ipAddress: sessions.ipAddress,
    })
    .from(sessions)
    .where(and(...conditions))
    .orderBy(desc(sessions.createdAt), desc(sessions.id))
    .limit(fetch);

  const hasMore = rows.length >= fetch;
  const page = rows.slice(0, opts.limit);
  const lastRow = page[page.length - 1];

  return {
    rows: page,
    hasMore,
    last:
      lastRow == null
        ? null
        : { unpinned: true, key: timestampKey(lastRow.createdAtKey), id: lastRow.id },
  };
}

/**
 * Revoke ONE session, if it belongs to `userId`. Returns false when it does
 * not exist or is somebody else's — two cases the route answers identically
 * with a 404 (D7: a denied read is byte-identical to a missing one, and an id
 * space of `bigserial` sessions is walkable).
 *
 * IDEMPOTENT BY CONSTRUCTION. `revoked_at` is NOT in the WHERE and the SET is
 * a `coalesce`, so revoking an already-revoked session is a second 204 with
 * the original timestamp intact, rather than a 404 that would tell a retrying
 * phone its session id had become somebody else's.
 */
export async function revokeSessionOwnedBy(
  ctx: DataContext,
  userId: number,
  sessionId: number,
): Promise<boolean> {
  const rows = await ctx.tx
    .update(sessions)
    .set({ revokedAt: sql`coalesce(${sessions.revokedAt}, now())` })
    .where(and(eq(sessions.id, sessionId), eq(sessions.userId, userId)))
    .returning({ id: sessions.id });
  return rows.length > 0;
}

/**
 * Sign out everywhere EXCEPT here.
 *
 * `POST /me/password` uses it: a password change is what somebody does when
 * they think their account is compromised, so leaving the attacker's session
 * alive makes the change theatre — but signing the person out of the tab they
 * just typed their new password into is the reason nobody does it.
 * `revokeAllSessions` remains the right call for a RESET, where the caller
 * holds an emailed token and not a session.
 */
export async function revokeOtherSessions(
  ctx: DataContext,
  userId: number,
  keepSessionId: number,
): Promise<void> {
  await ctx.tx
    .update(sessions)
    .set({ revokedAt: new Date() })
    .where(
      and(
        eq(sessions.userId, userId),
        ne(sessions.id, keepSessionId),
        isNull(sessions.revokedAt),
      ),
    );
}

/**
 * Stamp `last_seen_at` on the session this request authenticated with.
 *
 * THROTTLED BY THE CALLER, not here: `resolveSession` only calls this when the
 * stored value is older than `SESSION_TOUCH_INTERVAL_MS`, so the read path
 * stays a read on all but one request in fifteen minutes per session. Without
 * it `GET /sessions` renders "last seen" as the moment of sign-in forever,
 * which makes "log out my old phone" a question the list cannot answer.
 */
export async function touchSession(
  ctx: DataContext,
  sessionId: number,
): Promise<void> {
  await ctx.tx
    .update(sessions)
    .set({ lastSeenAt: new Date() })
    .where(eq(sessions.id, sessionId));
}

/**
 * Delete up to `limit` sessions that ENDED before `cutoff` — revoked (a
 * logout, a password change) or expired. Returns how many went, so the job
 * can loop until a short batch says there is nothing left.
 *
 * A live session is `revoked_at IS NULL AND expires_at > now()`, so with a
 * cutoff in the past neither arm can match one. See `runPurgeExpiredDataJob`.
 */
export async function deleteEndedSessionsForJob(
  ctx: DataContext,
  cutoff: Date,
  limit: number,
): Promise<number> {
  const batch = ctx.tx
    .select({ id: sessions.id })
    .from(sessions)
    .where(or(lt(sessions.revokedAt, cutoff), lt(sessions.expiresAt, cutoff)))
    .limit(limit);
  const rows = await ctx.tx
    .delete(sessions)
    .where(inArray(sessions.id, batch))
    .returning({ id: sessions.id });
  return rows.length;
}
