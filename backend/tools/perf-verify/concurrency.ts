/**
 * Pool exhaustion: does the service stay responsive under concurrent load?
 *
 * Two questions, not one:
 *
 *   1. Do N concurrent FEED loads still answer? (the S1 regression test — the
 *      old feed took 239 seconds for ten of them against a pool of 4)
 *   2. Does a cheap endpoint still answer while the pool is full of the
 *      EXPENSIVE endpoints this sweep found? A pool is a shared resource: one
 *      endpoint that holds a connection for four seconds takes the whole
 *      service down with it, and that is the failure that matters
 *      operationally.
 *
 *   DB=theta_bench_v1m node --experimental-strip-types tools/perf-verify/concurrency.ts
 */
import postgres from "postgres";

const DB = process.env.DB ?? "theta_bench_v1m";
if (!DB.startsWith("theta_bench_")) throw new Error(`refusing ${DB}`);
const PORT = Number(process.env.BENCH_PORT ?? 4998);
const BASE = `http://127.0.0.1:${PORT}`;
const POOL = process.env.DATABASE_POOL_MAX ?? "10";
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
process.env.DATABASE_POOL_MAX = POOL;

const admin = postgres(`postgres://theta:theta@127.0.0.1:5432/${DB}`, {
  max: 2,
  prepare: false,
});
const token = "k1.bench-token-1";
await admin`
  INSERT INTO sessions (user_id, token_hash, expires_at, last_seen_at)
  VALUES (1, ${hashToken(token)},
          now() + interval '30 days', now())
  ON CONFLICT DO NOTHING`;
const cookie = `_t=${token}`;

const { buildServer } = await import("../../src/server.ts");
const app = await buildServer();
await app.listen({ port: PORT, host: "127.0.0.1" });

function pct(xs: number[], q: number): number {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((q / 100) * s.length) - 1)] ?? 0;
}

async function hit(path: string): Promise<{ ms: number; status: number }> {
  const t = performance.now();
  try {
    const r = await fetch(BASE + path, { headers: { cookie } });
    await r.text();
    return { ms: performance.now() - t, status: r.status };
  } catch {
    return { ms: performance.now() - t, status: 0 };
  }
}

console.log(`\n=== ${DB}, pool=${POOL} ===\n`);

for (const n of [10, 25, 50, 100]) {
  await hit("/theta/feed?limit=20");
  const t0 = performance.now();
  const rs = await Promise.all(Array.from({ length: n }, () => hit("/theta/feed?limit=20")));
  const wall = performance.now() - t0;
  const ms = rs.map((r) => r.ms);
  console.log(
    `${String(n).padStart(3)} concurrent /theta/feed  wall=${wall.toFixed(0).padStart(6)}ms  ` +
      `p50=${pct(ms, 50).toFixed(0).padStart(5)}ms p95=${pct(ms, 95).toFixed(0).padStart(5)}ms ` +
      `max=${Math.max(...ms).toFixed(0).padStart(5)}ms  ` +
      `non-200=${rs.filter((r) => r.status !== 200).length}  ` +
      `throughput=${((n / wall) * 1000).toFixed(1)}/s`,
  );
}

// The real availability question: hold the pool with the endpoints the sweep
// found to be slow, and see whether anything else can still be served.
for (const [label, hog] of [
  ["/theta/groups  (whole-corpus ORDER BY)", "/theta/groups?limit=20"],
  ["/theta/search  (whole-corpus filter)", "/theta/search?q=forsamling"],
  ["/theta/feed?sort=popular", "/theta/feed?sort=popular&limit=20"],
] as const) {
  const inflight = Array.from({ length: 20 }, () => hit(hog));
  await new Promise((r) => setTimeout(r, 100));
  const probes: { ms: number; status: number }[] = [];
  for (let i = 0; i < 10; i++) probes.push(await hit("/theta/feed?limit=20"));
  const hogs = await Promise.all(inflight);
  const pm = probes.map((p) => p.ms);
  console.log(
    `\n20 concurrent ${label}\n` +
      `   hog:   p50=${pct(hogs.map((h) => h.ms), 50).toFixed(0)}ms  ` +
      `max=${Math.max(...hogs.map((h) => h.ms)).toFixed(0)}ms  ` +
      `non-200=${hogs.filter((h) => h.status !== 200).length}\n` +
      `   probe GET /theta/feed while they run: ` +
      `p50=${pct(pm, 50).toFixed(0)}ms p95=${pct(pm, 95).toFixed(0)}ms ` +
      `max=${Math.max(...pm).toFixed(0)}ms  ` +
      `non-200=${probes.filter((p) => p.status !== 200).length}`,
  );
}

await app.close();
await admin.end();
process.exit(0);
