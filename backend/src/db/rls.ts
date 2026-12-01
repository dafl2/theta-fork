import { sql } from "drizzle-orm";
import { withAfterCommit } from "./after-commit.ts";
import { db } from "./client.ts";
import type { ViewerId } from "./visibility.ts";

/**
 * The RLS contract.
 *
 * Row-level security on `groups`, `posts`, `post_attachments`, `conversations`
 * and `messages` is keyed on ONE GUC: `app.user_id`.
 *
 *   - Set to the viewer's id  -> the policies see a logged-in user.
 *   - Left unset / empty      -> the policies see an anonymous visitor,
 *                                i.e. public groups only.
 *
 * IT MUST BE SET WITH `SET LOCAL` SEMANTICS, INSIDE A TRANSACTION.
 * A plain `SET` is session-scoped, and under PgBouncer transaction pooling a
 * session is handed to whoever asks next — so a plain `SET` would leak one
 * user's identity into the next user's request. `set_config(key, value, true)`
 * is the parameterisable form of `SET LOCAL`: it is rolled back at COMMIT,
 * which makes it exactly as long-lived as the transaction that owns it.
 *
 * Equivalently, in raw SQL:
 *
 *     BEGIN;
 *     SELECT set_config('app.user_id', '4711', true);  -- or SET LOCAL app.user_id = '4711'
 *     ...queries...
 *     COMMIT;
 *
 * RLS IS A BACKSTOP, NOT THE MECHANISM. Reads still go through the repository
 * layer and still apply src/db/visibility.ts, because the predicate is what
 * makes the query use the right index and what the planner can push down. RLS
 * is what makes a repository that forgets return zero rows instead of
 * everything — the failure mode PR #107 shipped to production.
 */
export async function withViewer<T>(
  viewerId: ViewerId,
  fn: (tx: Parameters<Parameters<typeof db.transaction>[0]>[0]) => Promise<T>,
  /**
   * `database`: the pool to open the transaction on (the read replica's, for
   * `withReplicaData`). `verify`: before committing, prove the transaction is
   * still healthy — a body that caught and swallowed a refused write has left
   * it aborted, and Postgres would answer the COMMIT with a silent ROLLBACK.
   * The probe turns that into the 25P02 the caller falls back on.
   */
  opts: { database?: typeof db; verify?: boolean } = {},
): Promise<T> {
  const database = opts.database ?? db;
  // `withAfterCommit`: what a caller hands `afterCommit(tx, …)` runs once
  // this commits — see after-commit.ts.
  return withAfterCommit<Parameters<typeof fn>[0], T>(
    (body) => database.transaction(body),
    async (tx) => {
      // `true` = local to this transaction. Rolled back at COMMIT.
      await tx.execute(
        sql`select set_config('app.user_id', ${viewerId == null ? "" : String(viewerId)}, true)`,
      );
      const result = await fn(tx);
      if (opts.verify) await tx.execute(sql`select 1`);
      return result;
    },
  );
}

/**
 * Read back what the current transaction believes the viewer is. Test helper —
 * production code should never need to ask.
 */
export async function currentViewerId(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
): Promise<number | null> {
  const rows = await tx.execute<{ id: string | null }>(
    sql`select nullif(current_setting('app.user_id', true), '') as id`,
  );
  const raw = rows[0]?.id;
  return raw == null ? null : Number(raw);
}
