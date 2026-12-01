/**
 * How many SQL statements does one request issue?
 *
 * Counted from Postgres's own statement log rather than from anything the
 * application says about itself, so an ORM that quietly issues a second query
 * cannot hide. Requires the bench database to be logging:
 *
 *   docker exec theta-postgres psql -U discourse -d postgres \
 *     -c "ALTER DATABASE theta_bench_v1m SET log_statement='all'"
 *
 * then
 *
 *   DB=theta_bench_v1m node --experimental-strip-types \
 *     tools/perf-verify/query-count.ts '/theta/feed?limit=20' ...
 *   docker logs --tail 6000 theta-postgres 2>&1 \
 *     | grep -E 'LOG:  (execute|statement)' \
 *     | awk -f tools/perf-verify/count-between-markers.awk
 *
 * Each request is driven twice — the first warms caches and prepared
 * statements, the second is the one bracketed by markers.
 */
import postgres from "postgres";

const DB = process.env.DB ?? "theta_bench_v1m";
if (!DB.startsWith("theta_bench_")) throw new Error(`refusing ${DB}`);
const PORT = Number(process.env.BENCH_PORT ?? 4996);

process.env.DATABASE_URL = `postgres://theta_app:theta_app@127.0.0.1:5432/${DB}`;
process.env.DATABASE_ADMIN_URL = `postgres://theta:theta@127.0.0.1:5432/${DB}`;
process.env.THETA_MASTER_KEYS = `k1:${Buffer.alloc(32, 0x62).toString("base64")}`;
process.env.THETA_JOBS = "off";
process.env.LOG_LEVEL = "error";
process.env.COOKIE_SECURE = "0";

const marker = postgres(`postgres://theta:theta@127.0.0.1:5432/${DB}`, {
  max: 1,
  prepare: false,
});

const { buildServer } = await import("../../src/server.ts");
const app = await buildServer();
await app.listen({ port: PORT, host: "127.0.0.1" });

const cookie = "_t=bench-token-1";
for (const path of process.argv.slice(2)) {
  await fetch(`http://127.0.0.1:${PORT}${path}`, { headers: { cookie } });
  await new Promise((r) => setTimeout(r, 250));
  // nosemgrep: theta-postgres-unsafe-dynamic -- dev tool: a log marker; `path` is this script's own argv with quotes stripped
  await marker.unsafe(`SELECT 'ZZMARKERZZ ${path.replace(/'/g, "")}'`);
  await fetch(`http://127.0.0.1:${PORT}${path}`, { headers: { cookie } });
  await new Promise((r) => setTimeout(r, 250));
}
await marker.unsafe("SELECT 'ZZMARKERZZ (end)'");

await app.close();
await marker.end();
process.exit(0);
