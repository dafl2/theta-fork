/**
 * EXPLAIN the comment-thread recursive CTE that `listCommentsForRoots` issues,
 * with the SAME literal root-id list a real feed page produces — the shape of
 * the id list changes the planner's estimate, so a hand-written variant is not
 * the same statement.
 *
 *   DB=theta_bench_v1m node --experimental-strip-types tools/perf-verify/comments-explain.ts
 */
import { sql } from "drizzle-orm";

const DB = process.env.DB ?? "theta_bench_v300k";
if (!DB.startsWith("theta_bench_")) throw new Error(`refusing ${DB}`);
const VIEWER = Number(process.env.VIEWER ?? 1);

process.env.DATABASE_URL = `postgres://theta_app:theta_app@127.0.0.1:5432/${DB}`;
process.env.DATABASE_ADMIN_URL = `postgres://theta:theta@127.0.0.1:5432/${DB}`;
process.env.THETA_MASTER_KEYS = `k1:${Buffer.alloc(32, 0x62).toString("base64")}`;
process.env.THETA_JOBS = "off";
process.env.LOG_LEVEL = "error";

const { withData } = await import("../../src/data/context.ts");
const content = await import("../../src/data/content.ts");
const { appSql } = await import("../../src/db/client.ts");

const viewer = { id: VIEWER, admin: false, moderator: false } as any;

await withData(viewer, async (ctx) => {
  const rows = (await content.homeFeedPage(ctx, { sort: "newest", limit: 20, after: null })).entries.map((e) => e.row);
  const ids = rows.map((r) => r.id);
  // nosemgrep: theta-drizzle-sql-raw-dynamic -- dev tool: post ids from homeFeedPage, numbers
  const rootList = sql.raw(`(${ids.map(String).join(",")})`);
  console.log(`\n########## ${DB} — listCommentsForRoots for ${ids.length} roots ##########`);

  const plan = await ctx.tx.execute<Record<string, string>>(sql`
    EXPLAIN (ANALYZE, BUFFERS, COSTS OFF)
    WITH RECURSIVE thread AS (
      SELECT c.id, c.parent_id AS root_id
        FROM posts c
       WHERE c.parent_id IN ${rootList}
         AND c.deleted_at IS NULL
         AND c.hidden_at IS NULL
      UNION ALL
      SELECT c.id, t.root_id
        FROM posts c
        JOIN thread t ON c.parent_id = t.id
       WHERE c.deleted_at IS NULL
         AND c.hidden_at IS NULL
    )
    SELECT id, root_id FROM thread ORDER BY id ASC
  `);
  for (const r of plan) console.log(Object.values(r)[0]);
});

await appSql.end();
process.exit(0);
