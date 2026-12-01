/**
 * Break `assembleFeedItems` into its six repository calls and time each one.
 *
 * The phase breakdown says hydration/assembly is where a feed page's remaining
 * corpus-sensitivity lives; this says which of the six queries it is.
 *
 *   DB=theta_bench_v1m node --experimental-strip-types tools/perf-verify/assemble-phases.ts [runs]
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
const { appSql } = await import("../../src/db/client.ts");

const viewer = { id: VIEWER, admin: false, moderator: false } as any;

function p(xs: number[], q: number): number {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((q / 100) * s.length) - 1)] ?? 0;
}

const t: Record<string, number[]> = {
  listCommentsForRoots: [],
  attachmentsFor: [],
  reactionCountsFor: [],
  ownReactionsFor: [],
  pollsFor: [],
  affiliationsFor: [],
};
let nComments = 0;
let nIds = 0;

for (let i = 0; i < RUNS + 2; i++) {
  const measured = i >= 2;
  await withData(viewer, async (ctx) => {
    const rows = (await content.homeFeedPage(ctx, { sort: "newest", limit: 20, after: null })).entries.map((e) => e.row);
    const rootIds = rows.map((r) => r.id);

    let m0 = performance.now();
    const byRoot = await content.listCommentsForRoots(ctx, rootIds);
    const dComments = performance.now() - m0;

    const comments = [...byRoot.values()].flat();
    const allIds = [...rootIds, ...comments.map((c: any) => c.id)];
    nComments = comments.length;
    nIds = allIds.length;

    // Run them SEQUENTIALLY here (the real code runs them in Promise.all) so
    // each one's cost is its own and not the max of a pipeline.
    m0 = performance.now();
    await content.attachmentsFor(ctx, allIds);
    const dAtt = performance.now() - m0;

    m0 = performance.now();
    await content.reactionCountsFor(ctx, allIds);
    const dRc = performance.now() - m0;

    m0 = performance.now();
    await content.ownReactionsFor(ctx, allIds);
    const dOwn = performance.now() - m0;

    m0 = performance.now();
    await content.pollsFor(ctx, rootIds);
    const dPolls = performance.now() - m0;

    const pairs = [
      ...rows
        .filter((r: any) => !r.isAnonymous && r.authorId != null)
        .map((r: any) => ({ userId: r.authorId, groupId: r.groupId })),
      ...comments
        .filter((c: any) => !c.isAnonymous && c.authorId != null)
        .map((c: any) => ({ userId: c.authorId, groupId: c.groupId })),
    ];
    m0 = performance.now();
    await content.affiliationsFor(ctx, pairs);
    const dAff = performance.now() - m0;

    if (measured) {
      t.listCommentsForRoots!.push(dComments);
      t.attachmentsFor!.push(dAtt);
      t.reactionCountsFor!.push(dRc);
      t.ownReactionsFor!.push(dOwn);
      t.pollsFor!.push(dPolls);
      t.affiliationsFor!.push(dAff);
    }
  });
}

console.log(
  `\n=== ${DB} / viewer ${VIEWER} — assemble sub-queries (ms, ${RUNS} runs; ` +
    `${nComments} comments, ${nIds} ids) ===`,
);
for (const [name, xs] of Object.entries(t)) {
  console.log(
    `${name.padEnd(22)} p50=${p(xs, 50).toFixed(1).padStart(8)}  p95=${p(xs, 95).toFixed(1).padStart(8)}`,
  );
}

await appSql.end();
process.exit(0);
