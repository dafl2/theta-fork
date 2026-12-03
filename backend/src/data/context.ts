import { sql } from "drizzle-orm";
import type { TransactionSql } from "postgres";
import { db, readDb } from "../db/client.ts";
import { withViewer } from "../db/rls.ts";
import { replicaTransactions } from "../lib/metrics.ts";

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
  /** The transaction is on the read replica (`withReplicaData`). */
  readonly onReplica?: boolean;
}

/**
 * THE postgres.js HANDLE UNDER `ctx.tx`, for the few statements on a hot poll
 * path that are written as postgres.js tagged templates instead of Drizzle
 * (see `unreadNotificationCount`; each says why it is raw).
 *
 * IT IS THE TRANSACTION, NOT THE POOL. Drizzle's postgres-js driver opens
 * `db.transaction` with postgres.js `begin` and keeps the scoped client it
 * hands the callback as `tx.session.client` (drizzle-orm postgres-js/session.js,
 * `PostgresJsSession.transaction`; a savepoint keeps its own the same way).
 * So a statement sent on it runs on the one connection and inside the one
 * transaction `withViewer` ran `set_config('app.user_id', …, true)` on: the
 * same viewer, the same RLS, the same snapshot as every Drizzle read in the
 * request. `session` is internal to Drizzle and untyped; the check below makes
 * a Drizzle upgrade that moves it fail loudly here rather than run anything
 * on a connection the viewer was never set on. Only a scoped client has
 * `savepoint` (postgres.js src/index.js `scope`); the pool does not. The `in`
 * test reaches through src/db/prepared.ts's Proxy, which has no `has` trap.
 *
 * Tagged templates on it are prepared: the pools in src/db/client.ts set
 * `prepare: !transactionPooling`, and postgres.js prepares a tagged template
 * unless that is false.
 */
export function txSql(ctx: DataContext): TransactionSql {
  const client = (ctx.tx as unknown as { session?: { client?: unknown } }).session?.client;
  if (typeof client !== "function" || !("savepoint" in client)) {
    throw new Error("txSql: ctx.tx carries no postgres.js transaction client");
  }
  return client as TransactionSql;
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
 * A GET's HANDLER BODY, ON THE READ REPLICA when there is one.
 *
 * Postgres scales reads, not writes, across machines: the launch load test
 * (2026-12-01) saturated the primary on polls, feeds and comment trees while
 * the streaming replica beside it idled. So the body of a GET or HEAD runs
 * here (src/auth/plugin.ts) — sessions are still resolved on the primary, in
 * the onRequest hook, so a token minted a moment ago is never looked up on a
 * replica that has not received it yet.
 *
 * THE FALLBACK IS THE SAFETY NET, not an inventory. Some GETs write (a
 * last-seen mark, a lazily created row). Nobody has to find them: on the
 * replica the write is refused (25006), the transaction is thrown away, and
 * the whole body runs again on the primary. A body that CATCHES the refusal
 * and carries on has left its transaction aborted, which `verify` turns into
 * 25P02 before commit — same fallback. So does a hot-standby recovery
 * conflict (40001) and a replica that is not there (connection errors). The
 * body may therefore run twice; a GET's must be safe to (it is a GET).
 *
 * REPLICATION LAG: a reader can be a few milliseconds behind the primary. A
 * poll that misses a just-committed write sees it on the next poll; the
 * `?ifChanged=` tokens are built from what the replica returned, so they lag
 * with it rather than lying.
 */
export async function withReplicaData<T>(
  viewer: Viewer,
  fn: (ctx: DataContext) => Promise<T>,
): Promise<T> {
  if (!readDb) return withData(viewer, fn);
  try {
    const result = await withViewer(viewer.id, (tx) => fn({ viewer, tx, onReplica: true }), {
      database: readDb,
      verify: true,
    });
    replicaTransactions.inc({ outcome: "replica" });
    return result;
  } catch (err) {
    const reason = replicaFallbackReason(err);
    if (!reason) throw err;
    replicaTransactions.inc({ outcome: reason });
    return withData(viewer, fn);
  }
}

/** Why a replica transaction must be re-run on the primary, or null if it must not. */
function replicaFallbackReason(err: unknown): "write" | "conflict" | "unavailable" | null {
  for (let e: unknown = err, depth = 0; e != null && depth < 4; depth++) {
    const code = (e as { code?: unknown }).code;
    if (code === "25006" || code === "25P02") return "write";
    // 40001: "canceling statement due to conflict with recovery" on a standby.
    if (code === "40001") return "conflict";
    if (
      code === "57P01" || code === "57P02" || code === "57P03" ||
      code === "ECONNREFUSED" || code === "ENOTFOUND" || code === "ECONNRESET" ||
      code === "CONNECT_TIMEOUT" || code === "CONNECTION_CLOSED" ||
      code === "CONNECTION_ENDED" || code === "CONNECTION_DESTROYED"
    ) {
      return "unavailable";
    }
    // drizzle wraps the driver's error (`DrizzleQueryError.cause`).
    e = (e as { cause?: unknown }).cause;
  }
  return null;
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
    // The cancel must go to the server the statement runs on.
    void (ctx.onReplica && readDb ? readDb : db)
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
