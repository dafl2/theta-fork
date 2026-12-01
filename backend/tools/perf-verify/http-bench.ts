/**
 * INDEPENDENT end-to-end HTTP benchmark for the verification pass.
 *
 * Different from tools/feed-bench/bench.ts on purpose: that one calls the
 * repository functions directly, this one boots the real Fastify server and
 * measures `GET /theta/feed` and friends over HTTP with a real session cookie,
 * so hydration, serialization, the transaction wrapper and the connection pool
 * are all inside the measurement. A repository function that is fast and an
 * endpoint that is fast are two different claims.
 *
 *   DB=theta_bench_v300k node --experimental-strip-types tools/perf-verify/http-bench.ts [runs]
 *
 * Query counting: postgres.js is given a `debug` hook through a patched pool,
 * which is not possible from outside src/db/client.ts — so instead this file
 * counts with `pg_stat_statements`-free arithmetic: it reads
 * `pg_stat_database.xact_commit` and the per-table scan counters around each
 * request. See countScans().
 */
import postgres from "postgres";

const DB = process.env.DB ?? "theta_bench_v300k";
const RUNS = Number(process.argv[2] ?? 30);
const BENCH_KEYS = `k1:${Buffer.alloc(32, 0x62).toString("base64")}`;
const PORT = Number(process.env.BENCH_PORT ?? 4999);
const BASE = `http://127.0.0.1:${PORT}`;

if (!DB.startsWith("theta_bench_")) {
  throw new Error(`refusing to run against ${DB}`);
}

const admin = postgres(`postgres://theta:theta@127.0.0.1:5432/${DB}`, {
  max: 2,
  prepare: false,
});

async function mintCookie(userId: number): Promise<string> {
  const token = `k1.bench-token-${userId}`;
  const hash = hashToken(token);
  await admin`
    INSERT INTO sessions (user_id, token_hash, expires_at, last_seen_at)
    VALUES (${userId}, ${hash}, now() + interval '30 days', now())
    ON CONFLICT DO NOTHING`;
  return `_t=${token}`;
}

/* --------------------------------------------------------------- measuring */

interface Stat {
  label: string;
  p50: number;
  p95: number;
  min: number;
  max: number;
  rows: number;
  status: number;
  queries: number;
  seqScanPosts: number;
  postsRowsRead: number;
}

async function statSnapshot(): Promise<{
  calls: number;
  seq: number;
  read: number;
}> {
  const [row] = await admin`
    SELECT (SELECT sum(calls)::bigint FROM (
              SELECT xact_commit + xact_rollback AS calls
                FROM pg_stat_database WHERE datname = ${DB}) d) AS calls,
           (SELECT coalesce(seq_scan,0) FROM pg_stat_user_tables WHERE relname='posts') AS seq,
           (SELECT coalesce(seq_tup_read,0) + coalesce(idx_tup_fetch,0)
              FROM pg_stat_user_tables WHERE relname='posts') AS read`;
  return {
    calls: Number(row.calls ?? 0),
    seq: Number(row.seq ?? 0),
    read: Number(row.read ?? 0),
  };
}

function pct(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const i = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[i]!;
}

async function measure(
  label: string,
  path: string,
  cookie: string,
  runs = RUNS,
): Promise<Stat> {
  // Two warm-ups, not measured.
  let last: Response | null = null;
  let body: any = null;
  for (let i = 0; i < 2; i++) {
    last = await fetch(BASE + path, { headers: { cookie } });
    body = await last.json().catch(() => null);
  }

  const before = await statSnapshot();
  const times: number[] = [];
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    const res = await fetch(BASE + path, { headers: { cookie } });
    body = await res.json().catch(() => null);
    times.push(performance.now() - t0);
    last = res;
  }
  const after = await statSnapshot();

  times.sort((a, b) => a - b);
  const rows = Array.isArray(body?.posts)
    ? body.posts.length
    : Array.isArray(body?.notifications)
      ? body.notifications.length
      : Array.isArray(body?.conversations)
        ? body.conversations.length
        : Array.isArray(body?.results)
          ? body.results.length
          : Array.isArray(body?.groups)
            ? body.groups.length
            : Array.isArray(body?.events)
              ? body.events.length
              : Array.isArray(body)
                ? body.length
                : -1;

  return {
    label,
    p50: pct(times, 50),
    p95: pct(times, 95),
    min: times[0]!,
    max: times[times.length - 1]!,
    rows,
    status: last!.status,
    queries: (after.calls - before.calls) / runs,
    seqScanPosts: (after.seq - before.seq) / runs,
    postsRowsRead: (after.read - before.read) / runs,
  };
}

function print(s: Stat): void {
  console.log(
    `${s.label.padEnd(46)} ${String(s.status).padStart(3)}  ` +
      `p50=${s.p50.toFixed(1).padStart(9)}ms  p95=${s.p95.toFixed(1).padStart(9)}ms  ` +
      `max=${s.max.toFixed(1).padStart(9)}ms  rows=${String(s.rows).padStart(3)}  ` +
      `tx/req=${s.queries.toFixed(1).padStart(6)}  ` +
      `posts.seq/req=${s.seqScanPosts.toFixed(2).padStart(7)}  ` +
      `posts.rows/req=${s.postsRowsRead.toFixed(0).padStart(9)}`,
  );
}

/* ------------------------------------------------------------------- main */

process.env.DATABASE_URL = `postgres://theta_app:theta_app@127.0.0.1:5432/${DB}`;
process.env.DATABASE_ADMIN_URL = `postgres://theta:theta@127.0.0.1:5432/${DB}`;
process.env.THETA_MASTER_KEYS = BENCH_KEYS;
process.env.THETA_ACTIVE_KEY_ID = "k1";
process.env.THETA_JOBS = "off";
process.env.LOG_LEVEL = "error";
process.env.NODE_ENV = "development";
process.env.COOKIE_SECURE = "0";
// After the env above: hashToken reads the key ring from it (lazily, via config()).
const { hashToken } = await import("../../src/auth/tokens.ts");
process.env.DATABASE_POOL_MAX = process.env.DATABASE_POOL_MAX ?? "10";

const { buildServer } = await import("../../src/server.ts");
const app = await buildServer();
await app.listen({ port: PORT, host: "127.0.0.1" });

const heavy = await mintCookie(1); // 200 posts, 500 reactions
const light = await mintCookie(2); // 200 posts,  50 reactions

const [corpus] = await admin`
  SELECT (SELECT count(*) FROM posts) posts,
         (SELECT count(*) FROM posts WHERE parent_id IS NULL) roots,
         (SELECT count(*) FROM reactions) reactions,
         pg_size_pretty(pg_total_relation_size('posts')) size`;
console.log(
  `\n=== ${DB}: ${corpus.posts} posts (${corpus.roots} roots), ` +
    `${corpus.reactions} reactions, ${corpus.size} — ${RUNS} runs ===\n`,
);

const cases: [string, string, string][] = [
  ["GET /theta/feed (newest, heavy viewer)", "/theta/feed?limit=20", heavy],
  ["GET /theta/feed (newest, light viewer)", "/theta/feed?limit=20", light],
  ["GET /theta/feed?sort=recent_comments", "/theta/feed?sort=recent_comments&limit=20", heavy],
  ["GET /theta/feed?sort=popular", "/theta/feed?sort=popular&limit=20", heavy],
  ["GET /theta/groups/1/feed", "/theta/groups/1/feed?limit=20", heavy],
  ["GET /theta/groups/1/feed?sort=recent_comments", "/theta/groups/1/feed?sort=recent_comments&limit=20", heavy],
  ["GET /theta/groups/1/feed?sort=popular", "/theta/groups/1/feed?sort=popular&limit=20", heavy],

  // ---- the sweep: everything else whose cost might be set by the corpus ----
  ["GET /theta/search?q=body (very common term)", "/theta/search?q=body", heavy],
  ["GET /theta/search?q=body123 (rare term)", "/theta/search?q=body123", heavy],
  ["GET /theta/search?q=Group (group names)", "/theta/search?q=Group", heavy],
  ["GET /theta/notifications", "/theta/notifications?limit=20", heavy],
  ["GET /theta/conversations", "/theta/conversations?limit=20", heavy],
  ["GET /theta/conversations/unread-count", "/theta/conversations/unread-count", heavy],
  ["GET /theta/events", "/theta/events?limit=20", heavy],
  ["GET /theta/events/public", "/theta/events/public?limit=20", heavy],
  ["GET /theta/groups/1/events", "/theta/groups/1/events?limit=20", heavy],
  ["GET /theta/groups", "/theta/groups?limit=20", heavy],
  ["GET /theta/my-groups", "/theta/my-groups", heavy],
  ["GET /theta/groups/1", "/theta/groups/1", heavy],
  ["GET /theta/groups/1/members", "/theta/groups/1/members?limit=20", heavy],
  ["GET /theta/groups/1/media", "/theta/groups/1/media?limit=20", heavy],
  ["GET /theta/groups/locations", "/theta/groups/locations", heavy],
  ["GET /theta/users/search?q=User", "/theta/users/search?q=User", heavy],
  ["GET /theta/users/mention_candidates", "/theta/users/mention_candidates?q=user&group_id=1", heavy],
  ["GET /theta/fediverse/timeline", "/theta/fediverse/timeline?limit=20", heavy],
];

// ONLY= narrows the sweep to the cases whose label contains it, so a single
// endpoint can be re-measured after a seed change without re-running the
// multi-second ones.
const only = process.env.ONLY;
const results: Stat[] = [];
for (const [label, path, cookie] of cases) {
  if (only && !label.includes(only)) continue;
  const s = await measure(label, path, cookie);
  print(s);
  results.push(s);
}

// Page 2 of the cursor feed, using the real next_before the service handed out.
{
  const res = await fetch(`${BASE}/theta/feed?limit=20`, { headers: { cookie: heavy } });
  const body: any = await res.json();
  const before = body?.meta?.next_before;
  if (before) {
    const s = await measure(
      "GET /theta/feed page 2 (cursor, heavy)",
      `/theta/feed?limit=20&before=${encodeURIComponent(before)}`,
      heavy,
    );
    print(s);
    results.push(s);
  } else {
    console.log("no next_before in meta:", JSON.stringify(body?.meta));
  }
}

/* ----------------------------------------------------- concurrency / pool */

async function concurrency(n: number, path: string, cookie: string): Promise<void> {
  // Warm.
  await fetch(BASE + path, { headers: { cookie } });
  const t0 = performance.now();
  const settled = await Promise.all(
    Array.from({ length: n }, async () => {
      const t = performance.now();
      const r = await fetch(BASE + path, { headers: { cookie } });
      await r.text();
      return { ms: performance.now() - t, status: r.status };
    }),
  );
  const total = performance.now() - t0;
  const ms = settled.map((s) => s.ms).sort((a, b) => a - b);
  const bad = settled.filter((s) => s.status !== 200).length;
  console.log(
    `\n${n} concurrent ${path} (pool=${process.env.DATABASE_POOL_MAX}): ` +
      `wall=${total.toFixed(0)}ms  per-request p50=${pct(ms, 50).toFixed(0)}ms ` +
      `p95=${pct(ms, 95).toFixed(0)}ms max=${ms[ms.length - 1]!.toFixed(0)}ms  ` +
      `non-200=${bad}`,
  );
}

for (const n of [10, 50]) {
  await concurrency(n, "/theta/feed?limit=20", heavy);
}

// Responsiveness under load: does a cheap endpoint still answer while 50 feed
// requests are in flight? A pool that is exhausted makes the whole service
// unavailable, not just the slow endpoint.
{
  const inflight = Array.from({ length: 50 }, () =>
    fetch(`${BASE}/theta/feed?limit=20`, { headers: { cookie: heavy } }).then((r) => r.text()),
  );
  await new Promise((r) => setTimeout(r, 50));
  const probes: number[] = [];
  for (let i = 0; i < 10; i++) {
    const t = performance.now();
    const r = await fetch(`${BASE}/session/current.json`, { headers: { cookie: heavy } });
    await r.text();
    probes.push(performance.now() - t);
  }
  await Promise.all(inflight);
  probes.sort((a, b) => a - b);
  console.log(
    `probe GET /session/current.json during 50 in-flight feeds: ` +
      `p50=${pct(probes, 50).toFixed(0)}ms p95=${pct(probes, 95).toFixed(0)}ms ` +
      `max=${probes[probes.length - 1]!.toFixed(0)}ms`,
  );
}

await app.close();
await admin.end();
process.exit(0);
