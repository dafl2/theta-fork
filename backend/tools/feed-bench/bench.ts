/**
 * The S1 feed benchmark.
 *
 *   node --experimental-strip-types tools/feed-bench/bench.ts <db> [iterations]
 *
 * Runs the REAL repository functions (`homeFeedPage`, `groupFeed`)
 * against a synthetic corpus through the UNPRIVILEGED `theta_app` role, so RLS
 * is in force exactly as it is in a request, and reports p50/p95 wall time plus
 * the number of database round trips per call.
 *
 * It builds its OWN postgres client rather than importing `src/db/client.ts`,
 * for two reasons: the round-trip counter needs postgres-js's `debug` hook, and
 * a benchmark must not require a production module to grow a debug switch.
 */
import { drizzle } from "drizzle-orm/postgres-js";
import { sql } from "drizzle-orm";
import postgres from "postgres";
import * as schema from "../../src/db/schema/index.ts";
import * as contentRepo from "../../src/data/content.ts";
import type { DataContext, Tx } from "../../src/data/context.ts";

const database = process.argv[2];
const iterations = Number(process.argv[3] ?? 30);
if (!database?.startsWith("theta_bench_")) {
  throw new Error("refusing: database name must start with theta_bench_");
}

/**
 * Which seeded viewer to benchmark. The cost of a feed page is set by the
 * viewer's groups, so "the feed is Xms" is not a complete statement without
 * saying whose feed: user 1 is the heavy profile (200 posts, 500 reactions),
 * user 2 the light one (200 posts, 50 reactions). (The participation-ranked
 * `homeFeed` whose cost rose with the viewer's own activity is gone, OSO-1479.)
 */
const VIEWER_ID = Number(process.env.BENCH_VIEWER ?? 1);
const VIEWER = { id: VIEWER_ID, isStaff: false } as const;

let queries = 0;
const seen: { query: string; params: unknown[] }[] = [];
const client = postgres(
  `postgres://theta_app:theta_app@127.0.0.1:5432/${database}`,
  {
    max: 4,
    prepare: false,
    debug: (_c, query, params) => {
      queries += 1;
      seen.push({ query, params: params as unknown[] });
    },
  },
);
const db = drizzle(client, { schema, casing: "snake_case" });

/** The same shape `withData()` builds, over this benchmark's own client. */
async function withBenchData<T>(fn: (ctx: DataContext) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.user_id', ${String(VIEWER_ID)}, true)`);
    return fn({ viewer: VIEWER, tx: tx as Tx });
  });
}

function pct(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const i = Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length));
  return sorted[i]!;
}

async function measure(
  label: string,
  run: (ctx: DataContext) => Promise<unknown[]>,
): Promise<void> {
  // Two warm-ups: the first call pays for plan caching and cold buffers, and a
  // number that includes those is a number about this process, not the query.
  for (let i = 0; i < 2; i++) await withBenchData(run);

  const samples: number[] = [];
  let rows = 0;
  let roundTrips = 0;
  for (let i = 0; i < iterations; i++) {
    queries = 0;
    const t0 = performance.now();
    const out = await withBenchData(run);
    samples.push(performance.now() - t0);
    rows = out.length;
    // minus BEGIN, set_config and COMMIT, which every transaction pays.
    roundTrips = queries - 3;
  }
  samples.sort((a, b) => a - b);
  console.log(
    `${label.padEnd(28)} p50=${pct(samples, 50).toFixed(1).padStart(8)}ms  ` +
      `p95=${pct(samples, 95).toFixed(1).padStart(8)}ms  ` +
      `min=${samples[0]!.toFixed(1).padStart(8)}ms  ` +
      `queries=${String(roundTrips).padStart(3)}  rows=${rows}`,
  );
}

console.log(`\n=== ${database} ===`);
// The corpus size, counted through the OWNER connection. Counting it through
// `theta_app` outside a viewer transaction returns only what an anonymous
// visitor may see, which is a true number and the wrong one to label a
// benchmark with.
{
  const owner = postgres(
    `postgres://theta:theta@127.0.0.1:5432/${database}`,
    { max: 1, prepare: false },
  );
  const [row] = await owner`
    SELECT (SELECT count(*) FROM posts)::text AS posts,
           (SELECT count(*) FROM posts WHERE parent_id IS NULL)::text AS roots,
           (SELECT count(*) FROM memberships WHERE user_id = ${VIEWER_ID}
             AND status = 'active')::text AS viewer_groups`;
  console.log(
    `posts: ${row!.posts} (${row!.roots} roots) · viewer is in ${row!.viewer_groups} groups\n`,
  );
  await owner.end();
}

await measure("homeFeedPage (newest, page 1)", (ctx) =>
  contentRepo.homeFeedPage(ctx, { sort: "newest", limit: 20, after: null }).then((p) => p.entries),
);

// Page 2, resumed from the real cursor page 1 hands back.
const first = await withBenchData((ctx) => contentRepo.homeFeedPage(ctx, { sort: "newest", limit: 20, after: null }));
const tail = first.entries.at(-1);
const cursor = tail ? { key: tail.key, id: tail.row.id, unpinned: true } : null;
await measure("homeFeedPage (newest, page 2)", (ctx) =>
  contentRepo.homeFeedPage(ctx, { sort: "newest", limit: 20, after: cursor }).then((p) => p.entries),
);

await measure("homeFeedPage (recent)", (ctx) =>
  contentRepo.homeFeedPage(ctx, { sort: "recent_comments", limit: 20, after: null }).then((p) => p.entries),
);
await measure("homeFeedPage (popular)", (ctx) =>
  contentRepo.homeFeedPage(ctx, { sort: "popular", limit: 20, after: null }).then((p) => p.entries),
);
await measure("groupFeed (newest)", (ctx) =>
  contentRepo.groupFeed(ctx, 3, { limit: 20, offset: 0, page: 1, perPage: 20 }, "newest"),
);
await measure("groupFeed (recent)", (ctx) =>
  contentRepo.groupFeed(
    ctx,
    3,
    { limit: 20, offset: 0, page: 1, perPage: 20 },
    "recent_comments",
  ),
);
// The only `popular` the frontend can actually reach: the sort picker lives on
// the GROUP feed (`app/grupper/[slug]/GroupFeedClient.tsx`), not the home feed.
await measure("groupFeed (popular)", (ctx) =>
  contentRepo.groupFeed(ctx, 3, { limit: 20, offset: 0, page: 1, perPage: 20 }, "popular"),
);

// ------------------------------------------------------- concurrency
// Each slow feed request pins a pool connection for its whole duration, so the
// interesting number is not one request but ten at once against a pool of 4.
{
  const t0 = performance.now();
  await Promise.all(
    Array.from({ length: 10 }, () =>
      withBenchData((ctx) => contentRepo.homeFeedPage(ctx, { sort: "newest", limit: 20, after: null })),
    ),
  );
  console.log(
    `\n10 concurrent homeFeedPage calls (pool=4): ${(performance.now() - t0).toFixed(0)}ms total`,
  );
}

// ------------------------------------------------------------ EXPLAIN
if (process.env.BENCH_EXPLAIN === "1") {
  queries = 0;
  seen.length = 0;
  await withBenchData((ctx) => contentRepo.homeFeedPage(ctx, { sort: "newest", limit: 20, after: null }));
  const discovery = seen.find((s) => /viewer_groups/i.test(s.query));
  if (discovery) {
    console.log("\n--- discovery query ---\n" + discovery.query);
    await db.transaction(async (tx) => {
      await tx.execute(sql`select set_config('app.user_id', ${String(VIEWER_ID)}, true)`);
      // nosemgrep: theta-postgres-unsafe-dynamic -- dev benchmark: EXPLAIN of a query text this process captured from its own driver, with its own parameters bound
      const plan = await tx.unsafe(
        `EXPLAIN (ANALYZE, BUFFERS, SUMMARY) ${discovery.query}`,
        discovery.params as never[],
      );
      console.log(
        "\n--- EXPLAIN ANALYZE ---\n" +
          plan.map((r) => (r as Record<string, string>)["QUERY PLAN"]).join("\n"),
      );
    });
  }
}

await client.end();
