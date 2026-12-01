import { createRequire } from "node:module";
import PgBoss from "pg-boss";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { pgBossOptions } from "../src/modules/notifications/worker.ts";
import { admin } from "./factories.ts";

/**
 * CAN WE RUN MORE THAN ONE WORKER? — the condition on shipping the split
 *
 * `src/worker.ts` ships at one replica (theta-internal/port/media-pipeline.md §4.3), and
 * the decision to ship it at all was conditional on being able to scale it
 * horizontally afterwards. "pg-boss handles that" is a belief about a library;
 * this file is the evidence, taken from the version this repo actually pins
 * (pg-boss 11.1.2) and from the options this service actually constructs
 * (`pgBossOptions`, imported rather than copied).
 *
 * Two properties, and they fail differently.
 *
 *   1. JOB FETCH must be exclusive, or N workers each transcode the same video
 *      — N× the CPU for one result, and N racing writers for one output key.
 *      This is the property everybody assumes and it does hold: pg-boss's
 *      `fetchNextJob` selects `FOR UPDATE SKIP LOCKED` and flips the row to
 *      `active` in the SAME statement, so the loser of a race sees no row at
 *      all rather than a row it must then re-check.
 *
 *   2. THE CRON SWEEP must be cluster-wide, or N replicas each fire every
 *      schedule — two hourly digests, two event-reminder sweeps, two temp-ban
 *      expiries per tick. THIS IS THE ONE THAT WOULD BE EXPENSIVE TO GET WRONG,
 *      because it does not fail loudly: it sends members duplicate mail. It
 *      also holds, and by a mechanism that is worth naming precisely rather
 *      than trusting: `Timekeeper.onCron` runs the sweep only if
 *      `UPDATE pgboss.version SET cron_on = now() WHERE age(cron_on) > 30s
 *      RETURNING true` returns a row, which under READ COMMITTED exactly one
 *      instance can do per window.
 *
 * Both tests use their own pgboss schema. The property under test has nothing
 * to do with WHICH schema, and an isolated one keeps the assertions
 * deterministic — the service's own schema has live timekeepers in other tests
 * touching the same `version` row.
 */

const require = createRequire(import.meta.url);
/**
 * pg-boss's own SQL, not a copy of it. If a future upgrade changes how the
 * cron sweep is serialised — or drops the mechanism — this import or the
 * assertions below break, which is the point: the alternative is discovering
 * it from duplicate digest mail.
 */
const plans = require("pg-boss/src/plans.js") as {
  trySetCronTime: (schema: string, seconds: number) => string;
};
const Timekeeper = require("pg-boss/src/timekeeper.js") as {
  prototype: { cron: () => Promise<void> };
};

async function dropSchema(schema: string): Promise<void> {
  await admin.unsafe(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
}

describe("two worker processes, one queue", () => {
  const schema = "pgboss_scaling_fetch";
  const queue = "theta.scaling-probe";
  const workers: PgBoss[] = [];

  beforeAll(async () => {
    await dropSchema(schema);
    for (const _ of [0, 1]) {
      const instance = new PgBoss({
        // THE SERVICE'S OWN OPTIONS — connection, `max`, `schedule`. Only the
        // schema is overridden, and it is not part of what is being proved.
        ...pgBossOptions({ work: true }),
        schema,
      });
      instance.on("error", () => {
        // A stopping instance can log a closed-pool error; not a failure.
      });
      await instance.start();
      workers.push(instance);
    }
    await workers[0]!.createQueue(queue);
  }, 60_000);

  afterAll(async () => {
    await Promise.all(workers.map((w) => w.stop({ graceful: false })));
    await dropSchema(schema);
  }, 60_000);

  it("never hands the same job to both of them", async () => {
    const total = 12;
    const handled: { by: number; id: string }[] = [];

    // Everything is enqueued BEFORE either worker is consuming, so both start
    // their first poll against a queue that is already full. Otherwise the
    // instance that did the `send` tends to win every race and the test proves
    // nothing about the second one.
    for (let i = 0; i < total; i++) {
      await workers[0]!.send(queue, { i });
    }

    for (const [index, instance] of workers.entries()) {
      // `pollingIntervalSeconds` only makes the test fast: the default is 2 s
      // and pg-boss does not wake a worker on a send from another process, so
      // twelve jobs would otherwise take half a minute. Batch size is left at
      // the default of 1, which is what the service runs.
      await instance.work<{ i: number }>(queue, { pollingIntervalSeconds: 0.5 }, async (jobs) => {
        for (const job of jobs) {
          handled.push({ by: index, id: job.id });
          // Long enough that the other worker is polling while this one is
          // busy — which is the interleaving that a broken fetch would expose.
          await new Promise((r) => setTimeout(r, 25));
        }
      });
    }

    const deadline = Date.now() + 25_000;
    while (handled.length < total && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, 100));
    }

    // The assertion that matters: every job ran EXACTLY once across both
    // processes. A duplicate here is a second ffmpeg on the same video.
    const ids = handled.map((h) => h.id);
    expect(new Set(ids).size).toBe(total);
    expect(handled).toHaveLength(total);

    // And both of them really did work, so the run above was a race and not a
    // sequence. Not the property under test, but without it the assertion
    // above would pass on a single idle worker.
    const byWorker = new Set(handled.map((h) => h.by));
    expect(byWorker.size).toBe(2);
  }, 40_000);
});

describe("the cron sweep is a cluster-wide singleton", () => {
  const schema = "pgboss_scaling_cron";

  beforeAll(async () => {
    await dropSchema(schema);
    // Start and stop one instance purely to install the pgboss schema. With
    // nothing running afterwards, the `version.cron_on` row moves only when
    // this test moves it.
    const installer = new PgBoss({
      ...pgBossOptions({ work: false }),
      schema,
    });
    installer.on("error", () => {});
    await installer.start();
    await installer.stop({ graceful: false });
  }, 60_000);

  afterAll(async () => {
    await dropSchema(schema);
  }, 60_000);

  it("lets exactly one of two concurrent instances advance the clock", async () => {
    const sql = plans.trySetCronTime(schema, 30);

    // As if no instance had swept yet.
    await admin.unsafe(`UPDATE ${schema}.version SET cron_on = null`);

    // Two instances reaching the same moment at the same moment. The loser
    // blocks on the row lock, re-reads the winner's committed `cron_on` under
    // READ COMMITTED, finds the predicate false and updates nothing.
    const [first, second] = await Promise.all([
      admin.unsafe(sql),
      admin.unsafe(sql),
    ]);
    expect(first!.length + second!.length).toBe(1);

    // And a third, later, is still refused inside the same 30 s window — which
    // is what makes this a schedule that fires once cluster-wide rather than
    // once per replica.
    const third = await admin.unsafe(sql);
    expect(third.length).toBe(0);
  });

  it("also dedupes the enqueue itself, as a second line of defence", () => {
    /**
     * `Timekeeper.cron()` inserts every due schedule into `__pgboss__send-it`
     * with `singletonKey: name__key` and `singletonSeconds: 60`, so even a
     * sweep that somehow ran twice produces one job: the duplicate is refused
     * by a unique index in the database rather than delivered.
     *
     * Asserted against the pinned source because there is no fast, honest way
     * to observe it — a behavioural test would have to wait out a real cron
     * minute. If an upgrade removes either option, this fails and somebody
     * re-reads §4.3 before scaling past one replica.
     */
    const source = Timekeeper.prototype.cron.toString();
    expect(source).toContain("singletonKey");
    expect(source).toContain("singletonSeconds");
  });
});
