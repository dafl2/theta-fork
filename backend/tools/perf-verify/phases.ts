/**
 * Where does a feed request actually spend its time?
 *
 * The discovery query is the part the fix rewrote and the part the plan test
 * guards. The endpoint is discovery + hydration + serialization, and a
 * hydration step that is linear in the corpus would make the endpoint linear
 * however flat the discovery query is. So: time each phase separately, at both
 * corpus sizes, and see which numbers move.
 *
 *   DB=theta_bench_v1m VIEWER=1 node --experimental-strip-types tools/perf-verify/phases.ts [runs]
 */
const DB = process.env.DB ?? "theta_bench_v300k";
if (!DB.startsWith("theta_bench_")) throw new Error(`refusing ${DB}`);
const VIEWER = Number(process.env.VIEWER ?? 1);
const RUNS = Number(process.argv[2] ?? 15);

process.env.DATABASE_URL = `postgres://theta_app:theta_app@127.0.0.1:5432/${DB}`;
process.env.DATABASE_ADMIN_URL = `postgres://theta:theta@127.0.0.1:5432/${DB}`;
process.env.THETA_MASTER_KEYS = `k1:${Buffer.alloc(32, 0x62).toString("base64")}`;
process.env.THETA_JOBS = "off";
process.env.LOG_LEVEL = "error";

const { withData } = await import("../../src/data/context.ts");
const content = await import("../../src/data/content.ts");
const { assembleFeedItems } = await import("../../src/modules/content/assemble.ts");
const { appSql } = await import("../../src/db/client.ts");

const viewer = { id: VIEWER, admin: false, moderator: false } as any;

function p(xs: number[], q: number): number {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((q / 100) * s.length) - 1)] ?? 0;
}

const phases: Record<string, number[]> = {
  discovery: [],
  hydrate: [],
  assemble: [],
  total: [],
};

for (let i = 0; i < RUNS + 2; i++) {
  const measured = i >= 2; // two warm-ups
  await withData(viewer, async (ctx) => {
    const t0 = performance.now();
    // nosemgrep: theta-drizzle-execute-dynamic -- dev tool: homeFeedRankedPageQuery returns a SQL object, a sql`...` template
    const raw = await ctx.tx.execute<{ id: any; sort_key: any }>(
      content.homeFeedRankedPageQuery(ctx, "newest", { after: null, limit: 21 }),
    );
    const t1 = performance.now();

    const rows = (await content.homeFeedPage(ctx, { sort: "newest", limit: 20, after: null })).entries.map((e) => e.row);
    const t2 = performance.now();

    await assembleFeedItems(ctx, rows, { includeComments: true });
    const t3 = performance.now();

    if (measured) {
      phases.discovery!.push(t1 - t0);
      // homeFeedPage = discovery + hydrateFeed, so hydration alone is the residue.
      phases.hydrate!.push(t2 - t1 - (t1 - t0));
      phases.assemble!.push(t3 - t2);
      phases.total!.push(t1 - t0 + (t2 - t1) + (t3 - t2));
    }
    void raw;
  });
}

console.log(`\n=== ${DB} / viewer ${VIEWER} / ${RUNS} runs — phase breakdown (ms) ===`);
for (const [name, xs] of Object.entries(phases)) {
  console.log(
    `${name.padEnd(12)} p50=${p(xs, 50).toFixed(1).padStart(8)}  p95=${p(xs, 95).toFixed(1).padStart(8)}  min=${p(xs, 1).toFixed(1).padStart(8)}`,
  );
}

await appSql.end();
process.exit(0);
