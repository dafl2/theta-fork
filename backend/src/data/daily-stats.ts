import { sql } from "drizzle-orm";
import type { DataContext } from "./context.ts";

/**
 * The nightly row in `daily_stats` (drizzle/0159) for `day` (`YYYY-MM-DD`, a
 * Copenhagen date), with the active-user counts measured now. An upsert, so a
 * retried job overwrites its own row.
 *
 * SYSTEM CONTEXT ONLY (`withSystemData`): `theta_app` has no grant on the
 * table or the function, and the counts must not depend on a viewer.
 */
export async function snapshotDailyStats(ctx: DataContext, day: string): Promise<void> {
  await ctx.tx.execute(sql`SELECT app_snapshot_daily_stats(${day}::date, true)`);
}
