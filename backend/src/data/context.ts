import { sql } from "drizzle-orm";
import { db } from "../db/client.ts";
import { withViewer } from "../db/rls.ts";

/**
 * The handle every repository function takes as its FIRST, REQUIRED argument.
 *
 * It carries two things and only two things: WHO is asking, and the
 * transaction the RLS viewer has already been set on. A repository function
 * cannot be called without one, which is the mechanical reason a read cannot
 * "forget" the viewer — there is no code path that produces a query outside a
 * `withData()` transaction.
 */

/** The Drizzle transaction handle. */
export type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

export interface Viewer {
  /** `null` is the anonymous viewer — a real value, not a missing one. */
  readonly id: number | null;
  /** Platform staff (`users.admin` / `users.moderator`). NOT a group role. */
  readonly isStaff: boolean;
}

export const ANONYMOUS: Viewer = Object.freeze({ id: null, isStaff: false });

export interface DataContext {
  readonly viewer: Viewer;
  readonly tx: Tx;
}

/**
 * Open a transaction, pin the RLS viewer to it, and hand a DataContext to the
 * repositories. Every request handler body runs inside exactly one of these
 * (via `request.data()` — see src/auth/plugin.ts).
 *
 * The `SET LOCAL app.user_id` happens in `withViewer`, as the transaction's
 * first statement; see src/db/rls.ts for why that is transaction-local and not
 * session-scoped.
 */
export function withData<T>(
  viewer: Viewer,
  fn: (ctx: DataContext) => Promise<T>,
): Promise<T> {
  return withViewer(viewer.id, (tx) => fn({ viewer, tx }));
}

/**
 * RUN `statement`, AND STOP IT IN POSTGRES WHEN `signal` ABORTS (OSO-1117).
 *
 * The browser drops a search the reader has typed past, but the query it
 * started would run on to the end. On abort this asks Postgres to cancel what
 * this transaction's backend is running — `pg_cancel_backend`, sent on a
 * second pooled connection, since this one is busy — and the statement fails
 * with SQLSTATE 57014, as a statement timeout does.
 *
 * Armed for this one statement only: the backend goes back to the pool when
 * the transaction ends, and an abort after that must not cancel whatever the
 * next request runs on it. The cancel waits for a free connection of its own,
 * so it may arrive after that has happened; it therefore names this
 * transaction too (its start, `now()`), and a backend now running another
 * one is left alone.
 */
export async function cancellable<T>(
  ctx: DataContext,
  signal: AbortSignal | undefined,
  statement: () => Promise<T>,
): Promise<T> {
  if (!signal) return statement();
  if (signal.aborted) throw new DOMException("The request was abandoned", "AbortError");
  const rows = await ctx.tx.execute<{ pid: number; started: string }>(
    sql`SELECT pg_backend_pid() AS pid, now()::text AS started`,
  );
  const self = [...rows][0];
  const cancel = () => {
    if (self == null) return;
    void db
      .execute(
        sql`SELECT pg_cancel_backend(pid) FROM pg_stat_activity
             WHERE pid = ${self.pid} AND xact_start = ${self.started}::timestamptz`,
      )
      .catch(() => {});
  };
  signal.addEventListener("abort", cancel, { once: true });
  // An abort while the pid was being read fired before anyone listened.
  if (signal.aborted) cancel();
  try {
    return await statement();
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}

/**
 * Making "count, then decide, then write" atomic.
 *
 * A cap — "you may create at most N of these" — is a read the write depends
 * on, and READ COMMITTED gives it no protection: two requests both count 99,
 * both insert, and the cap is 101. It is not a hypothetical; it is what a
 * double-click does.
 *
 * A UNIQUE constraint solves the cases that are about ONE row (see
 * `moderation_words`, and `polls_post_id_name_key`). A cap is about the SHAPE
 * OF A SET and has no such constraint to lean on, so the check and the write
 * have to be serialised against each other some other way.
 *
 * `pg_advisory_xact_lock` is that way, and it is preferred here over
 * SERIALIZABLE or a `SELECT ... FOR UPDATE` on a parent row because:
 *
 *   - it is scoped to ONE actor. Two different users writing at the same
 *     instant never wait for each other; only the same user's two clicks do.
 *   - it needs no row to lock. There is no row that owns the set to take a
 *     FOR UPDATE on, and inventing one to hold a lock would be worse.
 *   - it is released at COMMIT or ROLLBACK, by the transaction, not by us.
 *     There is no leak path and no unlock to forget.
 *
 * THE NAMESPACE MUST BE UNIQUE PER KIND OF LOCK. Two features that both lock
 * "user 4711" under the same namespace would serialise against each other for
 * no reason, so every caller declares its own from `LockScope`.
 *
 * Call it as the FIRST statement of the transaction that does the check and
 * the write, and do both inside that one transaction. A lock taken in one
 * `request.data()` and a write done in another protects nothing.
 */
/**
 * THE REGISTRY IS EMPTY TODAY. Its only entry was the remote-account
 * subscription cap, and that feature was removed (ruling O-23); the mechanism
 * is kept because the next cap will need it and because
 * `src/http/idempotency.ts` reasons against it. `LockScopeId` is therefore
 * `never` until an entry is added, which is the honest type: with no declared
 * namespace there is no valid call, and adding one line here re-enables the
 * function without weakening the "every caller declares its own namespace"
 * rule above.
 */
export const LockScope = {} as const satisfies Record<string, number>;

export type LockScopeId = (typeof LockScope)[keyof typeof LockScope];

export async function lockActor(
  ctx: DataContext,
  scope: LockScopeId,
  actorId: number,
): Promise<void> {
  // One bigint key: the int4 pair cannot carry a fifteen-digit id (OSO-883).
  await ctx.tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${scope}::text || ':' || ${actorId}::text, 0))`,
  );
}
