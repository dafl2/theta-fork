import { and, desc, eq, gt, isNull, sql } from "drizzle-orm";
import { groupCreationRequests, users } from "../db/schema/index.ts";
import type { DataContext } from "./context.ts";

/**
 * THE LAUNCH PAGE'S PENDING REQUESTS (OSO-1499, `/opret-faellesskab`). No RLS
 * on the table (drizzle/0148): the anonymous form writes a row and the
 * anonymous redeems spend it, by token hash or by address and code.
 */

export type GroupCreationRequest = typeof groupCreationRequests.$inferSelect;
type NewGroupCreationRequest = Omit<
  typeof groupCreationRequests.$inferInsert,
  "id" | "createdAt" | "confirmedAt" | "failedAttempts"
>;

export async function createRequest(ctx: DataContext, row: NewGroupCreationRequest): Promise<void> {
  await ctx.tx.insert(groupCreationRequests).values(row);
}

/**
 * A NEW REQUEST FROM THE SAME ADDRESS, before it is stored ("Send koden igen",
 * or the form corrected). Two rules, both from what the mail on top of the
 * inbox should mean:
 *
 *   every earlier code from this address stops working: the code is typed
 *   back by address alone, so only the newest request may take one
 *   (`lockNewestCodeRequest` reads that one anyway; this makes it so for an
 *   older request too);
 *
 *   an earlier LINK for the same group name stops working too. Another
 *   group's link is left alone: one person may start two communities.
 *
 * Marked, not deleted (`confirmed_at` is "spent or superseded", as on
 * `email_tokens`), so their wrong guesses still count against the address.
 */
export async function supersedeRequests(ctx: DataContext, creatorEmail: string, groupName: string): Promise<void> {
  const mine = and(eq(groupCreationRequests.creatorEmail, creatorEmail), isNull(groupCreationRequests.confirmedAt));
  await ctx.tx.update(groupCreationRequests).set({ codeHash: null }).where(mine);
  await ctx.tx
    .update(groupCreationRequests)
    .set({ confirmedAt: new Date() })
    .where(and(mine, sql`lower(${groupCreationRequests.groupName}) = lower(${groupName})`));
}

/** Unconfirmed and unexpired: what both redeems may still spend. */
const live = () => and(isNull(groupCreationRequests.confirmedAt), gt(groupCreationRequests.expiresAt, sql`now()`));

/**
 * Spend the request the token names: unconfirmed and unexpired, in ONE
 * statement, so of two presses of the same link exactly one gets the row.
 * `null` for an unknown, spent or expired token alike.
 */
export async function spendRequest(ctx: DataContext, tokenHash: string): Promise<GroupCreationRequest | null> {
  const rows = await ctx.tx
    .update(groupCreationRequests)
    .set({ confirmedAt: new Date() })
    .where(and(eq(groupCreationRequests.tokenHash, tokenHash), live()))
    .returning();
  return rows[0] ?? null;
}

/**
 * The request the token names, NOT spent: what the confirm page shows before
 * the press. Unconfirmed and unexpired, as `spendRequest` would take it;
 * `null` otherwise.
 */
export async function findLiveRequest(ctx: DataContext, tokenHash: string): Promise<GroupCreationRequest | null> {
  const rows = await ctx.tx
    .select()
    .from(groupCreationRequests)
    .where(and(eq(groupCreationRequests.tokenHash, tokenHash), live()))
    .limit(1);
  return rows[0] ?? null;
}

/**
 * The address's NEWEST live request, LOCKED for the rest of the transaction:
 * the one a typed code is checked against. The lock is `lockLiveLoginCode`'s
 * reason: concurrent guesses queue on the row, and each sees the count the one
 * before it left, so "five wrong guesses spend it" is a cap.
 */
export async function lockNewestCodeRequest(ctx: DataContext, creatorEmail: string): Promise<GroupCreationRequest | null> {
  const rows = await ctx.tx
    .select()
    .from(groupCreationRequests)
    .where(and(eq(groupCreationRequests.creatorEmail, creatorEmail), live()))
    .orderBy(desc(groupCreationRequests.id))
    .limit(1)
    .for("update");
  return rows[0] ?? null;
}

/** Wrong codes typed for the address since `since`, over all its requests: the per-address cap. */
export async function wrongCodesSince(ctx: DataContext, creatorEmail: string, since: Date): Promise<number> {
  const rows = await ctx.tx
    .select({ n: sql<number>`coalesce(sum(${groupCreationRequests.failedAttempts}), 0)::int` })
    .from(groupCreationRequests)
    .where(and(eq(groupCreationRequests.creatorEmail, creatorEmail), gt(groupCreationRequests.createdAt, since)));
  return rows[0]?.n ?? 0;
}

/** Count one wrong code against the request, and spend the CODE on the `spendAt`th. The link lives on. */
export async function recordWrongCode(ctx: DataContext, id: number, spendAt: number): Promise<void> {
  await ctx.tx
    .update(groupCreationRequests)
    .set({
      failedAttempts: sql`${groupCreationRequests.failedAttempts} + 1`,
      codeHash: sql`CASE WHEN ${groupCreationRequests.failedAttempts} + 1 >= ${spendAt}
                         THEN NULL ELSE ${groupCreationRequests.codeHash} END`,
    })
    .where(eq(groupCreationRequests.id, id));
}

/** Spend a request the code matched. The row is locked, so this cannot lose a race. */
export async function spendRequestById(ctx: DataContext, id: number): Promise<GroupCreationRequest | null> {
  const rows = await ctx.tx
    .update(groupCreationRequests)
    .set({ confirmedAt: new Date() })
    .where(and(eq(groupCreationRequests.id, id), live()))
    .returning();
  return rows[0] ?? null;
}

/**
 * Give the request back: a redeem spent it and then failed to carry it out,
 * so pressing the button or typing the code again must work rather than fail.
 *
 * ONLY WHILE IT STILL CARRIES THIS REDEEM'S OWN STAMP (`spentAt`, what the
 * spend returned). `expireRequestsOfUser` stamps it again when the password
 * is reset or changed in between, and then it stays spent (OSO-1616).
 */
export async function unspendRequest(ctx: DataContext, id: number, spentAt: Date): Promise<void> {
  await ctx.tx
    .update(groupCreationRequests)
    .set({ confirmedAt: null })
    .where(and(eq(groupCreationRequests.id, id), eq(groupCreationRequests.confirmedAt, spentAt)));
}

/**
 * Spend every request still out at the ACCOUNT's address (OSO-1616): what a
 * password reset and a password change do. For an existing account the mail
 * is a sign-in link (7 days) and code (15 minutes), and it is not on
 * `email_tokens`, so `expireAllEmailTokens` does not reach it. Marked spent,
 * which both redeems answer as they answer a used one, before any account or
 * group is touched. By address, as `signInCreator` finds the account:
 * `creator_email` is stored lowercased.
 *
 * AN ALREADY SPENT ROW IS STAMPED AGAIN, on purpose: a redeem that spent it
 * a moment ago and then fails gives it back only while its own stamp is still
 * on it (`unspendRequest`).
 */
export async function expireRequestsOfUser(ctx: DataContext, userId: number): Promise<void> {
  await ctx.tx
    .update(groupCreationRequests)
    .set({ confirmedAt: new Date() })
    .where(
      sql`${groupCreationRequests.creatorEmail} = (SELECT lower(${users.email}) FROM ${users} WHERE ${users.id} = ${userId})`,
    );
}

/**
 * The nightly purge: every request past `expires_at`, confirmed or not. A
 * confirmed one's group is the record; an unconfirmed one was never acted on.
 */
export async function deleteExpiredForJob(ctx: DataContext, now: Date, limit: number): Promise<number> {
  const rows = await ctx.tx.execute(sql`
    DELETE FROM group_creation_requests WHERE id IN (
      SELECT id FROM group_creation_requests WHERE expires_at < ${now.toISOString()}::timestamptz LIMIT ${limit})
    RETURNING id`);
  return (rows as unknown as unknown[]).length;
}
