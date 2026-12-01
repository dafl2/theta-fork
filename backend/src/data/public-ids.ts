import { sql } from "drizzle-orm";
import type { DataContext } from "./context.ts";

export type ReservedIdTable =
  | "conversations"
  | "messages"
  | "dm_reports"
  | "group_bot_traces"
  | "notifications";

/**
 * DRAW A ROW'S ID BEFORE ITS INSERT, from the column's own default (OSO-883:
 * `gen_public_id`, or `gen_time_public_id` for the time-ordered `messages`
 * ids, drizzle/0076) — so the row gets exactly the id the default would have
 * given it. Each caller says why it cannot simply let the default fire: an
 * `INSERT … RETURNING` that RLS would refuse, or a sealed DM field whose AAD
 * names the row.
 */
export async function reservePublicId(
  ctx: DataContext,
  table: ReservedIdTable,
  opts: { timeOrdered?: boolean } = {},
): Promise<number> {
  const fn = sql.raw(opts.timeOrdered ? "gen_time_public_id" : "gen_public_id");
  const rows = await ctx.tx.execute<{ id: string }>(sql`SELECT ${fn}(${table}::regclass)::text AS id`);
  const id = Number([...rows][0]?.id);
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error(`could not reserve an id in ${table}`);
  return id;
}
