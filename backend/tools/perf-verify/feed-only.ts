/**
 * `GET /theta/feed?sort=newest` over HTTP, and nothing else.
 *
 * Used for the BEFORE measurement: with the pre-fix `src/data/content.ts`
 * checked out and drizzle/0007's indexes dropped, a full sweep would take
 * hours, and the concurrency block at the end of http-bench.ts would take
 * longer than the rest of the verification put together.
 *
 *   DB=theta_bench_v300k RUNS=5 node --experimental-strip-types tools/perf-verify/feed-only.ts
 */
import postgres from "postgres";

const DB = process.env.DB ?? "theta_bench_v300k";
if (!DB.startsWith("theta_bench_")) throw new Error(`refusing ${DB}`);
const RUNS = Number(process.env.RUNS ?? 5);
const PORT = Number(process.env.BENCH_PORT ?? 4997);
const BASE = `http://127.0.0.1:${PORT}`;
const BENCH_KEYS = `k1:${Buffer.alloc(32, 0x62).toString("base64")}`;

process.env.DATABASE_URL = `postgres://theta_app:theta_app@127.0.0.1:5432/${DB}`;
process.env.DATABASE_ADMIN_URL = `postgres://theta:theta@127.0.0.1:5432/${DB}`;
process.env.THETA_MASTER_KEYS = BENCH_KEYS;
process.env.THETA_ACTIVE_KEY_ID = "k1";
process.env.THETA_JOBS = "off";
process.env.LOG_LEVEL = "error";
process.env.COOKIE_SECURE = "0";
// After the env above: hashToken reads the key ring from it (lazily, via config()).
const { hashToken } = await import("../../src/auth/tokens.ts");

const admin = postgres(`postgres://theta:theta@127.0.0.1:5432/${DB}`, {
  max: 2,
  prepare: false,
});

async function cookieFor(userId: number): Promise<string> {
  const token = `k1.bench-token-${userId}`;
  await admin`
    INSERT INTO sessions (user_id, token_hash, expires_at, last_seen_at)
    VALUES (${userId},
            ${hashToken(token)},
            now() + interval '30 days', now())
    ON CONFLICT DO NOTHING`;
  return `_t=${token}`;
}

const { buildServer } = await import("../../src/server.ts");
const app = await buildServer();
await app.listen({ port: PORT, host: "127.0.0.1" });

const [idx] = await admin`
  SELECT count(*)::int AS n FROM pg_indexes
   WHERE tablename = 'posts' AND indexname LIKE 'posts_feed_group_%'`;
const [corpus] = await admin`SELECT count(*)::int AS n FROM posts`;
console.log(
  `\n=== ${DB}: ${corpus.n} posts, ${idx.n}/3 of drizzle/0007's indexes present, ${RUNS} runs ===`,
);

function pct(xs: number[], q: number): number {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((q / 100) * s.length) - 1)] ?? 0;
}

for (const [who, userId] of [
  ["heavy (200 posts, 500 reactions)", 1],
  ["light (200 posts,  50 reactions)", 2],
] as const) {
  const cookie = await cookieFor(userId);
  await fetch(`${BASE}/theta/feed?limit=20`, { headers: { cookie } }); // warm
  const times: number[] = [];
  let rows = -1;
  for (let i = 0; i < RUNS; i++) {
    const t = performance.now();
    const r = await fetch(`${BASE}/theta/feed?limit=20`, { headers: { cookie } });
    const body: any = await r.json();
    times.push(performance.now() - t);
    rows = body?.posts?.length ?? -1;
  }
  console.log(
    `viewer ${userId} ${who}  p50=${pct(times, 50).toFixed(1).padStart(10)}ms  ` +
      `p95=${pct(times, 95).toFixed(1).padStart(10)}ms  ` +
      `min=${Math.min(...times).toFixed(1).padStart(10)}ms  rows=${rows}`,
  );
}

await app.close();
await admin.end();
process.exit(0);
