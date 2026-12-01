# The feed benchmark

Stage has ~7,400 posts. Nothing you can learn there tells you what the feed
does at production scale, and "it felt fast on stage" is how
`GET /theta/feed?limit=20` reached 41 seconds at 300k posts without a single
test noticing. This harness builds a corpus large enough for the question to
have an answer, and drives the **real repository functions** against it through
the unprivileged `theta_app` role, so row-level security is in force exactly as
it is in a request.

```bash
# 1. Build a throwaway corpus. The name MUST start with theta_bench_ — the
#    script issues DROP DATABASE and this cluster also carries
#    discourse_development and theta_port.
tools/feed-bench/setup.sh theta_bench_300k   300000
tools/feed-bench/setup.sh theta_bench_1m    1000000

# 2. Measure. BENCH_VIEWER picks which seeded viewer's feed to load.
node --experimental-strip-types tools/feed-bench/bench.ts theta_bench_300k 30
BENCH_VIEWER=2 node --experimental-strip-types tools/feed-bench/bench.ts theta_bench_1m 30

# 3. Look at a plan.
docker exec -i theta-postgres psql -U discourse -d theta_bench_300k -X -q \
  < tools/feed-bench/after-explain.sql
```

`baseline-explain.sql` is the query as it stood on `port/integration`, kept so
the before/after is reproducible rather than remembered.

## Two viewers, because one number is not a description

The cost of a feed page is set by the **viewer's own activity**, not by the
corpus: the participation half of the ranking is built from the posts the
viewer wrote and the posts they reacted to. The seed therefore creates two
members of the same twelve groups:

| viewer | posts | reactions |
|---|---|---|
| `1` (heavy) | 200 | 500 |
| `2` (light) | 200 | 50 |

Quoting one of them without saying which is how a benchmark becomes marketing.

## What was measured (this host, 4 cores / 7GB, other agents active)

`homeFeed`, page 1, `limit=20`, p50 of 30 runs after two warm-ups:

| corpus | viewer | before | after |
|---|---|---|---|
| 300k | light | 41,772ms | **40.1ms** |
| 300k | heavy | 41,772ms | **121.3ms** |
| 1M | light | — | **38.4ms** |
| 1M | heavy | — | **118.9ms** |

Flat between 300k and 1M, which is the property that matters. Ten concurrent
feed loads against a pool of 4 went from 239,562ms to 173ms.

The residue is almost entirely row-level-security function calls — 38µs per
`posts` row read, 82µs per `reactions` row — and their number is set by the
viewer, not the database. `sort=popular` is the one feed that is still linear,
on purpose — its key is a time-decayed engagement score whose numerator counts
`reactions` rows, and there is no stored reaction count to index. The reasoning
is at `feedPlan` in `src/data/content.ts`.
