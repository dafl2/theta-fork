import { and, desc, eq, gt, isNull, sql } from "drizzle-orm";
import { signupRequests, users } from "../db/schema/index.ts";
import type { DataContext } from "./context.ts";

/**
 * OPEN SIGN-UP'S PENDING REQUESTS (`/login/opret-konto` without an
 * invitation). No RLS on the table (drizzle/0163): the anonymous form writes
 * a row and the anonymous redeem spends it, by address and code. The rules
 * are `group-creation.ts`'s, which are login codes' (OSO-866).
 */

export type SignupRequest = typeof signupRequests.$inferSelect;
type NewSignupRequest = Omit<typeof signupRequests.$inferInsert, "id" | "createdAt" | "confirmedAt" | "failedAttempts">;

export async function createRequest(ctx: DataContext, row: NewSignupRequest): Promise<void> {
  await ctx.tx.insert(signupRequests).values(row);
}

/**
 * A NEW REQUEST FROM THE SAME ADDRESS ("Send igen", or the form filled in
 * again): every earlier one stops working, so only the code in the newest
 * mail signs anybody up. Marked, not deleted (`confirmed_at` is "spent or
 * superseded"), so their wrong guesses still count against the address.
 */
export async function supersedeRequests(ctx: DataContext, email: string): Promise<void> {
  await ctx.tx
    .update(signupRequests)
    .set({ codeHash: null, confirmedAt: new Date() })
    .where(and(eq(signupRequests.email, email), isNull(signupRequests.confirmedAt)));
}

/** Unconfirmed and unexpired. */
const live = () => and(isNull(signupRequests.confirmedAt), gt(signupRequests.expiresAt, sql`now()`));

/**
 * The live request this browser made for the address (its key's hash),
 * LOCKED for the rest of the transaction: the one a typed code is checked
 * against. Only the newest request of an address is live (`supersedeRequests`),
 * so somebody else's newer request — their password — leaves this one dead,
 * never takes its place. Concurrent guesses queue on the row, so "five wrong
 * guesses spend it" is a cap (`lockLiveLoginCode`'s reason).
 */
export async function lockRequest(
  ctx: DataContext,
  email: string,
  requestTokenHash: string,
): Promise<SignupRequest | null> {
  const rows = await ctx.tx
    .select()
    .from(signupRequests)
    .where(and(eq(signupRequests.email, email), eq(signupRequests.requestTokenHash, requestTokenHash), live()))
    .orderBy(desc(signupRequests.id))
    .limit(1)
    .for("update");
  return rows[0] ?? null;
}

/** Wrong codes typed for the address since `since`, over all its requests: the per-address cap. */
export async function wrongCodesSince(ctx: DataContext, email: string, since: Date): Promise<number> {
  const rows = await ctx.tx
    .select({ n: sql<number>`coalesce(sum(${signupRequests.failedAttempts}), 0)::int` })
    .from(signupRequests)
    .where(and(eq(signupRequests.email, email), gt(signupRequests.createdAt, since)));
  return rows[0]?.n ?? 0;
}

/** Count one wrong code against the request, and spend the code on the `spendAt`th. */
export async function recordWrongCode(ctx: DataContext, id: number, spendAt: number): Promise<void> {
  await ctx.tx
    .update(signupRequests)
    .set({
      failedAttempts: sql`${signupRequests.failedAttempts} + 1`,
      codeHash: sql`CASE WHEN ${signupRequests.failedAttempts} + 1 >= ${spendAt}
                         THEN NULL ELSE ${signupRequests.codeHash} END`,
    })
    .where(eq(signupRequests.id, id));
}

/** Spend a request the code matched. The row is locked, so this cannot lose a race. */
export async function spendRequestById(ctx: DataContext, id: number): Promise<SignupRequest | null> {
  const rows = await ctx.tx
    .update(signupRequests)
    .set({ confirmedAt: new Date(), codeHash: null })
    .where(and(eq(signupRequests.id, id), live()))
    .returning();
  return rows[0] ?? null;
}

/**
 * Spend every request still out at the ACCOUNT's address: what a password
 * reset and a password change do (OSO-1616, as `group-creation.ts`). For an
 * existing account a request's code is a sign-in, so a password reset must
 * end it as it ends every other one.
 */
export async function expireRequestsOfUser(ctx: DataContext, userId: number): Promise<void> {
  await ctx.tx
    .update(signupRequests)
    .set({ confirmedAt: new Date(), codeHash: null })
    .where(
      and(
        isNull(signupRequests.confirmedAt),
        sql`${signupRequests.email} = (SELECT lower(${users.email}) FROM ${users} WHERE ${users.id} = ${userId})`,
      ),
    );
}

/** The nightly purge: every request past `expires_at`, spent or not. Its password hash goes with it. */
export async function deleteExpiredForJob(ctx: DataContext, now: Date, limit: number): Promise<number> {
  const rows = await ctx.tx.execute(sql`
    DELETE FROM signup_requests WHERE id IN (
      SELECT id FROM signup_requests WHERE expires_at < ${now.toISOString()}::timestamptz LIMIT ${limit})
    RETURNING id`);
  return (rows as unknown as unknown[]).length;
}
