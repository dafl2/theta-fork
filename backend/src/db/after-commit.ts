import { reportError } from "../sentry.ts";

/**
 * WORK THAT MUST NOT START UNTIL THE TRANSACTION HAS COMMITTED.
 *
 * A push job reaches pg-boss on its own connection, outside the transaction
 * that wrote the notification it delivers. Enqueued from inside that
 * transaction, a worker can claim it before the commit and find no row. The
 * old answer was to delay every push job two seconds (`startAfterSeconds: 2`)
 * and hope the commit was in by then — two seconds on every DM's push, on top
 * of the worker's poll.
 *
 * This is the other answer: the transaction's opener (`withViewer`,
 * `withSystemData`) registers a list per transaction, a caller adds to it with
 * `afterCommit(tx, fn)`, and the opener runs the list once `COMMIT` has
 * returned. A rolled-back transaction runs none of it — no job for a message
 * that was never saved.
 *
 * WHICH TO USE, SINCE OSO-1616. A hook lives in this process's memory, so a
 * process that stops between the COMMIT and the hook has saved the row and
 * lost the job, and nothing finds it again. Two cases:
 *
 * - The follow-up is a JOB, and the write is not complete without it (the
 *   invitation's mail, the broadcast's fan-out): `enqueueInTx(ctx, …)` in
 *   `modules/notifications/queue.ts`. The job row is written by the same
 *   transaction, so both exist or neither does, and no worker sees the job
 *   before the commit. No delay and no hook. At most one send with a
 *   `singletonKey` or a debounce per transaction, as its last statement, or
 *   two transactions can deadlock on the key: see `enqueueInTx`.
 * - Anything else that must wait for the commit and may be lost with the
 *   process (a call to another service, an in-process dispatch, a job nobody
 *   would miss): `afterCommit`, as before.
 *
 * `enqueue()` on its own, from inside a transaction, is neither: the job is
 * visible before the commit and survives a rollback.
 *
 * NOT EVERY TX IS REGISTERED: a savepoint (`tx.transaction()`) or a handle a
 * test made itself. `afterCommit` returns false for those, and the caller
 * keeps its old, delayed path — so a missed registration costs latency, never
 * a lost or premature job.
 *
 * A FAILURE HERE CANNOT UNDO THE COMMIT. Rethrown, it would be a 500 that a
 * client retries, or a failed pg-boss job that pg-boss retries — and either
 * writes the thing a second time. So each hook's error is reported and
 * swallowed, and the next hook still runs. A hook that can fail transiently
 * retries on its own (`enqueuePush`).
 *
 * ONE TRANSACTION, ONE LIST, AND ONLY WHILE IT IS OPEN. The entry is removed
 * once the transaction settles, so a late `afterCommit` on a ctx kept past its
 * transaction gets `false` (and its caller's fallback) rather than a hook
 * that will never run.
 */

type Hook = () => Promise<void>;

const pending = new WeakMap<object, Hook[]>();

/** Queue `fn` to run after `tx` commits. False when `tx` is not one we opened. */
export function afterCommit(tx: object, fn: Hook): boolean {
  const hooks = pending.get(tx);
  if (!hooks) return false;
  hooks.push(fn);
  return true;
}

/**
 * Wrap a transaction opener: `open` is `db.transaction`'s shape. The hooks run
 * after it resolves — i.e. after COMMIT — and never when it throws.
 */
export async function withAfterCommit<Tx extends object, T>(
  open: (body: (tx: Tx) => Promise<T>) => Promise<T>,
  fn: (tx: Tx) => Promise<T>,
): Promise<T> {
  const hooks: Hook[] = [];
  let opened: Tx | undefined;
  let result: T;
  try {
    result = await open((tx) => {
      opened = tx;
      pending.set(tx, hooks);
      return fn(tx);
    });
  } finally {
    if (opened) pending.delete(opened);
  }
  for (const hook of hooks) {
    try {
      await hook();
    } catch (err) {
      reportError(err, { where: "after-commit" });
      // eslint-disable-next-line no-console
      console.error("[after-commit] hook failed after the commit", err);
    }
  }
  return result;
}
