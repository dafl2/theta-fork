# The endpoint benchmark

`tools/feed-bench/` measures the feed's **repository functions**. This measures
**endpoints** — the real Fastify server, over HTTP, with a real session cookie,
so hydration, serialization, the transaction wrapper and the connection pool
are all inside the number. The distinction is not academic: the feed fix made
the discovery query flat between 300k and 1M posts, and `GET /theta/feed` grew
2.5x anyway, because six hydration queries the repository benchmark never
called were doing something else.

**Stage has ~7,400 posts. None of what this harness finds is observable there.**
Every number below comes from synthetic corpora built by
`tools/feed-bench/setup.sh`, which refuses any database whose name does not
start with `theta_bench_` because it issues `DROP DATABASE` on a cluster that
also carries `theta_port` and `discourse_development`.

## Building the corpora

```bash
tools/feed-bench/setup.sh theta_bench_v300k  300000    # ~25s
tools/feed-bench/setup.sh theta_bench_v1m   1000000    # ~50s

# The tables feed-bench does not populate — notifications, conversations,
# messages, events, RSVPs — at a size proportional to the post corpus, so the
# sweep past the feed has something to measure.
for pair in "theta_bench_v300k 300000" "theta_bench_v1m 1000000"; do
  set -- $pair
  docker exec -i theta-postgres psql -U discourse -d "$1" -X -q \
    -v ON_ERROR_STOP=1 -v n_posts=$2 < tools/perf-verify/seed-extra.sql
done
```

## The tools

| script | answers |
|---|---|
| `http-bench.ts` | p50/p95 of 26 endpoints over HTTP, plus the concurrency block. `ONLY=` narrows it to labels containing a substring. |
| `feed-only.ts` | just `GET /theta/feed?sort=newest`, for both viewers — used for the BEFORE run, where a full sweep would take hours. |
| `phases.ts` | splits a feed request into discovery / hydration / assembly. |
| `assemble-phases.ts` | splits assembly into its six repository calls. |
| `explain.ts` | `EXPLAIN (ANALYZE, BUFFERS)` of the statement the service actually issues — the SQL comes from the repository builder, never retyped. |
| `comments-explain.ts` | the same for `listCommentsForRoots`, with the literal root-id list a real feed page produces (the id-list shape changes the plan). |
| `concurrency.ts` | N concurrent feed loads, and whether a cheap request still answers while the pool is full of the expensive endpoints. |
| `query-count.ts` | statements per request, counted from Postgres's own log rather than from anything the application claims. |

```bash
DB=theta_bench_v1m node --experimental-strip-types tools/perf-verify/http-bench.ts 15
DB=theta_bench_v1m VIEWER=1 node --experimental-strip-types tools/perf-verify/explain.ts home
DB=theta_bench_v1m node --experimental-strip-types tools/perf-verify/concurrency.ts

# Statement counts need the database to be logging; reset it afterwards.
docker exec theta-postgres psql -U discourse -d postgres \
  -c "ALTER DATABASE theta_bench_v1m SET log_statement='all'"
DB=theta_bench_v1m node --experimental-strip-types tools/perf-verify/query-count.ts \
  '/theta/feed?limit=20' '/theta/groups?limit=20'
docker logs --tail 6000 theta-postgres 2>&1 | grep -E 'LOG:  (execute|statement)' \
  | awk -f tools/perf-verify/count-between-markers.awk
docker exec theta-postgres psql -U discourse -d postgres \
  -c "ALTER DATABASE theta_bench_v1m RESET log_statement"
```

## Two viewers, and why the seed makes them different

A feed page's cost is set by the **viewer's own activity**, not by the corpus:
the participation half of the ranking is built from the posts the viewer wrote
and the posts they reacted to. Viewer `1` is heavy (200 posts, 500 reactions),
viewer `2` is light (200 posts, 50 reactions). Quoting one of them without
saying which is how a benchmark becomes marketing.

## What was measured (this host: 4 cores, 7GB, Postgres 17.10 with
## `shared_buffers`=128MB, `jit`=on, other agents active)

`GET /theta/feed?sort=newest&limit=20`, p50 over 20 runs after a warm-up:

| corpus | viewer | before (pre-fix code, drizzle/0007 dropped) | after | after, `jit=off` |
|---|---|---|---|---|
| 300k | heavy | 10,422ms | 60.1ms | 63.0ms |
| 300k | light | 10,330ms | 33.1ms | 36.7ms |
| 1M | heavy | 32,925ms | 133.0ms | **65.6ms** |
| 1M | light | 33,009ms | 115.6ms | **37.0ms** |

The before column is 3.16x for a 3.33x corpus — linear, as claimed. The after
column is flat *once JIT is out of the way*; the 2x that is left at `jit=on` is
S1d, and it is not in the query the fix rewrote.

Statement count is **35 for `GET /theta/feed` at both 300k and 1M** — constant
in the corpus, which is the property that matters.

## The health warnings

- **Stage configuration is not production configuration.** `shared_buffers` here
  is 128MB and the whole 1M corpus is ~1GB, so some of the absolute numbers are
  cache-residency effects rather than work. Where that mattered the buffer
  counts are quoted alongside the milliseconds.
- **`jit_above_cost` is a deployment setting.** Postgres ships `jit=on`; whether
  production runs it is not knowable from this host, and S1d's severity depends
  entirely on that. Check it before deciding how urgent S1d is.
- **Real production is a separate Kubernetes deployment at app.theta.dk and is
  not reachable from here.** Everything above is synthetic data at synthetic
  scale on synthetic hardware. It is evidence about the shape of the cost
  curves, not about production wall-clock.
