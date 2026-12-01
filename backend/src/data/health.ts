import { sql } from "drizzle-orm";
import type { DataContext } from "./context.ts";

/**
 * The health endpoint's database probe.
 *
 * It lives here rather than in src/server.ts for one reason, and it is the
 * point of the whole directory: `src/server.ts` may not import `drizzle-orm`
 * or the connection pool, because that is how a "just this once" raw query
 * outside the repository layer gets written. `test/chokepoint.test.ts` fails
 * the build if it does. A one-line exception would have been the first crack.
 */
export async function pingDatabase(ctx: DataContext): Promise<void> {
  await ctx.tx.execute(sql`select 1`);
}
