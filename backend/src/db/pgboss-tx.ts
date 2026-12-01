import { is } from "drizzle-orm";
import { PgTransaction } from "drizzle-orm/pg-core";
import { appSql, type db } from "./client.ts";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

interface PostgresJsClient {
  unsafe(text: string, values: unknown[]): Promise<Iterable<Record<string, unknown>>>;
}

/**
 * RUN ONE OF pg-boss's OWN STATEMENTS ON OUR TRANSACTION.
 *
 * pg-boss's `send()` and `insert()` take a `db` option: an object that runs
 * the `$1`-numbered INSERT it wrote, with its values, on a connection of the
 * caller's choosing. This is that, for a drizzle transaction, and it is how
 * `enqueueInTx` puts a job in the transaction it belongs to
 * (`modules/notifications/worker.ts`). It is for nothing else.
 *
 * It goes to postgres.js under drizzle (`unsafe(text, values)`), because
 * drizzle has no call that takes numbered text with a values array. The
 * values stay bound parameters. The one value a send binds is the job as a
 * JSON string for a `json` placeholder; postgres.js would encode that string
 * as JSON a second time, and does not here because drizzle turns its JSON
 * serialisers off on the clients it wraps.
 *
 * `session.client` is drizzle's own field, not its API. If an upgrade moves
 * it, this throws before any statement, so the caller's transaction is not
 * aborted, and `test/enqueue-in-tx.test.ts` fails.
 */
export async function runPgBossSql(
  tx: Tx,
  text: string,
  values: unknown[] = [],
): Promise<Record<string, unknown>[]> {
  // The pool-level `db` has the same shape and would run this outside any transaction.
  if (!is(tx, PgTransaction)) {
    throw new Error("runPgBossSql was given something that is not a transaction");
  }
  const client = (tx as unknown as { session?: { client?: Partial<PostgresJsClient> } }).session
    ?.client;
  if (typeof client?.unsafe !== "function") {
    throw new Error("the transaction's postgres.js client is not where src/db/pgboss-tx.ts expects it");
  }
  // nosemgrep: theta-postgres-unsafe-dynamic -- pg-boss's own statement text; its values are bound parameters
  return [...(await client.unsafe(text, values))];
}

/** The role a request's transaction runs as: whoever `DATABASE_URL` logs in as. */
export async function requestRole(): Promise<string> {
  const [row] = await appSql<{ role: string }[]>`SELECT current_user AS role`;
  return row!.role;
}
