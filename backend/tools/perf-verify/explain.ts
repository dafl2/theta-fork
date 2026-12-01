/**
 * EXPLAIN (ANALYZE, BUFFERS) the statement the service ACTUALLY issues.
 *
 * The query text is taken from the repository builder, not retyped, so this
 * cannot drift from what a request runs (which is the flaw in a hand-copied
 * .sql file). Runs as `theta_app` with the RLS viewer set, exactly like a
 * request.
 *
 *   DB=theta_bench_v1m VIEWER=1 node --experimental-strip-types tools/perf-verify/explain.ts [which]
 *
 * which: home | ranked-recent | ranked-popular | group | group-popular
 */
import { sql, type SQL } from "drizzle-orm";

const DB = process.env.DB ?? "theta_bench_v300k";
if (!DB.startsWith("theta_bench_")) throw new Error(`refusing ${DB}`);
const VIEWER = Number(process.env.VIEWER ?? 1);
const WHICH = process.argv[2] ?? "home";

process.env.DATABASE_URL = `postgres://theta_app:theta_app@127.0.0.1:5432/${DB}`;
process.env.DATABASE_ADMIN_URL = `postgres://theta:theta@127.0.0.1:5432/${DB}`;
process.env.THETA_MASTER_KEYS = `k1:${Buffer.alloc(32, 0x62).toString("base64")}`;
process.env.THETA_JOBS = "off";
process.env.LOG_LEVEL = "error";

const { withData } = await import("../../src/data/context.ts");
const content = await import("../../src/data/content.ts");
const { appSql } = await import("../../src/db/client.ts");

const viewer = {
  id: VIEWER,
  admin: false,
  moderator: false,
} as any;

const builders: Record<string, (ctx: any) => SQL> = {
  // limit + 1: what `homeFeedPage` asks for, to learn `hasMore` honestly.
  home: (ctx) => content.homeFeedNewestPageQuery(ctx, { after: null, limit: 21 }),
  "ranked-recent": (ctx) =>
    content.homeFeedRankedPageQuery(ctx, "recent_comments", { after: null, limit: 21 }),
  "ranked-popular": (ctx) =>
    content.homeFeedRankedPageQuery(ctx, "popular", { after: null, limit: 21 }),
  group: (ctx) =>
    content.groupFeedQuery(ctx, 1, { limit: 20, offset: 0, page: 1 } as any, "newest"),
  "group-popular": (ctx) =>
    content.groupFeedQuery(ctx, 1, { limit: 20, offset: 0, page: 1 } as any, "popular"),
};

const build = builders[WHICH];
if (!build) throw new Error(`unknown: ${WHICH}. one of ${Object.keys(builders).join(", ")}`);

// Warm, then measure — the first execution of any plan pays for pages that a
// steady-state server would already hold.
// nosemgrep: theta-drizzle-execute-dynamic -- dev tool: `build` returns the SQL object of the reader being explained, a sql`...` template in src/data
await withData(viewer, (ctx) => ctx.tx.execute(build(ctx)));

const rows = await withData(viewer, (ctx) =>
  ctx.tx.execute<Record<string, string>>(
    sql`EXPLAIN (ANALYZE, BUFFERS, VERBOSE false, SETTINGS) ${build(ctx)}`,
  ),
);
console.log(`\n########## ${DB} / viewer ${VIEWER} / ${WHICH} ##########`);
for (const r of rows) console.log(Object.values(r)[0]);

await appSql.end();
process.exit(0);
