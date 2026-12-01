import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import path from "node:path";
import PgBoss from "pg-boss";
import { afterAll, describe, expect, it } from "vitest";
import { QUEUES } from "../src/modules/notifications/queue.ts";
import { pgBossOptions, QUEUE_OPTIONS } from "../src/modules/notifications/worker.ts";
import { admin } from "./factories.ts";

/**
 * THE WORKER ENTRY POINT — boots under the real loader, and dies when it can't
 *
 * The sibling of test/boot-smoke.test.ts, for the second entrypoint. Read that
 * file for WHY a spawned process is the only way to test this: vitest
 * transpiles, so the suite never asks `node --experimental-strip-types` to
 * parse anything, and the two parameter-property incidents it describes both
 * reached a running deploy with a green suite behind them. `src/worker.ts` is
 * shipped by the same image as `src/index.ts` but started by a different
 * command, so nothing that covers one covers the other.
 *
 * Four cases. The third is the one with an opinion in it; the fourth is about
 * the OTHER entrypoint, because a split has two halves and the half that fails
 * silently is the web one:
 *
 *   1. IT STARTS, and it actually opens the queue — queues declared, schedules
 *      installed — and it shuts down cleanly on SIGTERM.
 *   2. IT HEARS SIGTERM DURING THE BOOT TOO, and still exits 0. The pair to
 *      (1): that one signals a worker that has finished booting, this one
 *      signals it as early as it can be heard, and the difference between them
 *      is where the handler is registered. OSO-667.
 *   3. IT EXITS NON-ZERO when the queue will not open. This is the deliberate
 *      difference from `src/index.ts`, where the same failure is logged and
 *      survived ("loud, not fatal") because an API with no queue still serves
 *      every read and write. A WORKER with no queue has nothing else to do, and
 *      one that logs an error and then sits idle is the worst available
 *      outcome: video uploads stay at status='processing' and composers spin,
 *      with nothing a member or an operator can see. Non-zero is what makes
 *      systemd's `Restart=on-failure` and the kubelet's `restartPolicy` the
 *      liveness story for a process that binds no port.
 *   4. THE WEB PROCESS AT `THETA_JOBS=enqueue` declares every queue and
 *      consumes none of them. See that describe block for why that is the
 *      expensive one to get wrong.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.resolve(here, "..");
const entryPoint = path.join(backendRoot, "src", "worker.ts");
const webEntryPoint = path.join(backendRoot, "src", "index.ts");

/** Its own pgboss schema, so this never disturbs the service's own. */
const SCHEMA = "pgboss_entrypoint_test";

/**
 * And a SECOND one for the boot-signal case, which needs a `queue` table to
 * lock before the worker it is testing has created one. It installs the schema
 * itself rather than borrowing the one above, so that case does not depend on
 * the order the cases run in — it is a fixture, not a result.
 */
const LOCK_SCHEMA = "pgboss_boot_signal_test";

/** The queue-split and `status` cases' own schema (OSO-1450 stage 4). */
const SPLIT_SCHEMA = "pgboss_queue_split_test";
const migrationCli = path.join(backendRoot, "src", "bunny-migration-main.ts");

/** A port nothing else on this host is listening on, released before we use it. */
async function freePort(): Promise<number> {
  return await new Promise((resolve, reject) => {
    const probe = createServer();
    probe.on("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      if (address == null || typeof address === "string") {
        probe.close();
        reject(new Error("no port"));
        return;
      }
      const { port } = address;
      probe.close(() => resolve(port));
    });
  });
}

interface Spawned {
  child: ChildProcess;
  output: () => string;
  exited: () => { code: number | null; signal: string | null } | null;
  waitForExit: (ms: number) => Promise<{
    code: number | null;
    signal: string | null;
  } | null>;
}

function spawnEntry(entry: string, env: Record<string, string>, args: string[] = []): Spawned {
  const child = spawn(process.execPath, ["--experimental-strip-types", entry, ...args], {
    cwd: backendRoot,
    env: {
      ...process.env,
      // The configuration the deployed process actually parses, including the
      // guards in config() that only fire in production.
      NODE_ENV: "production",
      THETA_MASTER_KEYS: `k1:${Buffer.alloc(32, 0x42).toString("base64")}`,
      THETA_ACTIVE_KEY_ID: "k1",
      // The test Postgres has no TLS; production refuses this without the flag.
      DATABASE_TLS_DISABLED: "1",
      // Production refuses the local DM key provider (config.ts). Nothing here
      // asks for a DM key, so an OpenBao that never answers is enough.
      DM_KEY_PROVIDER: "openbao",
      OPENBAO_ADDR: "http://127.0.0.1:1",
      LOG_LEVEL: "silent",
      PGBOSS_SCHEMA: SCHEMA,
      ...env,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  let output = "";
  child.stdout?.on("data", (chunk: Buffer) => (output += chunk.toString()));
  child.stderr?.on("data", (chunk: Buffer) => (output += chunk.toString()));

  let exited: { code: number | null; signal: string | null } | null = null;
  child.on("exit", (code, signal) => (exited = { code, signal }));

  return {
    child,
    output: () => output,
    exited: () => exited,
    async waitForExit(ms) {
      const deadline = Date.now() + ms;
      while (Date.now() < deadline) {
        if (exited) return exited;
        await new Promise((r) => setTimeout(r, 100));
      }
      return exited;
    },
  };
}

function spawnWorker(env: Record<string, string>, args: string[] = []): Spawned {
  return spawnEntry(entryPoint, env, args);
}

/**
 * How many `theta.*` queues a booting process declares. A floor, not an
 * equality: adding a queue must not fail this test, and the point of the
 * assertion is that the process declares the WHOLE set rather than none.
 */
const DECLARED_QUEUES = 8;

/** The cron schedules the WORKER installs. A floor, for the same reason. */
const INSTALLED_SCHEDULES = 4;

afterAll(async () => {
  await admin.unsafe(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
});

describe("the worker boots under the real loader", () => {
  it("opens the queue, installs the schedules, and stops on SIGTERM", async () => {
    const worker = spawnWorker({ THETA_JOBS: "all" });

    try {
      // Wait for the queue to be open rather than for a fixed sleep: the
      // evidence is in the database, which is also what proves the process did
      // more than parse.
      const deadline = Date.now() + 30_000;
      let queues = 0;
      let schedules = 0;
      while (Date.now() < deadline && !worker.exited()) {
        const rows = await admin.unsafe(
          `SELECT
             (SELECT count(*) FROM ${SCHEMA}.queue WHERE name LIKE 'theta.%') AS queues,
             (SELECT count(*) FROM ${SCHEMA}.schedule) AS schedules`,
        ).catch(() => null);
        if (rows) {
          queues = Number(rows[0]!.queues);
          schedules = Number(rows[0]!.schedules);
          /**
           * WAIT FOR ALL OF THEM, NOT FOR THE FIRST ONE — the same bug the
           * web-entrypoint block below was fixed for, still living up here.
           * That is OSO-497, and it cost a re-run on the night of 2026-08-26.
           *
           * IT IS THE SCHEDULES, NOT THE QUEUES, and that is worth stating
           * because the obvious guess is wrong. Polling a booting worker every
           * 15 ms observes:
           *
           *     0/0  ->  9/0  ->  9/1  ->  9/4        (queues/schedules)
           *
           * The queues land together; the CRON SCHEDULES are installed one at
           * a time. So the old `queues > 0 && schedules > 0` break fired at
           * `9/1` — and the next line asserted `schedules >= 4` and failed,
           * about a process that was doing exactly the right thing a moment
           * later. The ticket guessed a race with the startup logging; the
           * log line is innocent, it is simply attached to every failure
           * message in this file by `worker.output()`.
           *
           * The bound is the SAME named constant the assertion uses, so the
           * loop and the assertion cannot drift apart again: waiting for one
           * number and asserting another is precisely what the bug is.
           */
          if (queues >= DECLARED_QUEUES && schedules >= INSTALLED_SCHEDULES) {
            break;
          }
        }
        await new Promise((r) => setTimeout(r, 250));
      }

      expect(
        worker.exited(),
        `the worker exited instead of working:\n${worker.output()}`,
      ).toBeNull();
      // Every queue in QUEUES is declared — by the createQueue loop, which sits
      // outside `if (work)` precisely so the web process can declare them too.
      expect(queues, worker.output()).toBeGreaterThanOrEqual(DECLARED_QUEUES);
      // And the cron schedules are installed HERE, in the process that
      // consumes. This is the half the web process must not do.
      expect(schedules, worker.output()).toBeGreaterThanOrEqual(
        INSTALLED_SCHEDULES,
      );

      worker.child.kill("SIGTERM");
      const exit = await worker.waitForExit(20_000);
      expect(exit, `no exit after SIGTERM:\n${worker.output()}`).not.toBeNull();
      expect(exit!.code, worker.output()).toBe(0);
    } finally {
      if (!worker.exited()) worker.child.kill("SIGKILL");
    }
  }, 90_000);

  /**
   * THE SAME SHUTDOWN, SIGNALLED WHILE THE PROCESS IS STILL BOOTING — OSO-667.
   *
   * The case above waits for a booted worker, so it only ever asserts the
   * shutdown of one. This one asserts that the SIGTERM HANDLER IS ARMED BEFORE
   * THE BOOT, which is the property that stopped that case from being a race:
   * the handlers used to be registered at the bottom of `src/worker.ts`, below
   * `await startNotificationJobs()`, and Node's default action for SIGTERM
   * terminates the process until the listener exists. A worker signalled in
   * that window exits with NO code and the signal that killed it, which is
   * `expected null to be +0` in CI whenever a loaded runner made the window
   * wide enough to hit.
   *
   * IT BLOCKS THE BOOT RATHER THAN RACING IT, and that is the whole design of
   * this case. The first two drafts signalled on a MARKER and were therefore
   * themselves timing assumptions — a test whose teeth are a race, in a fix
   * about removing races. Both markers lag the process they are watching: the
   * banner `worker.ts` prints after arming its handlers is a write to a pipe,
   * read after a flush, and pg-boss's schema becomes visible to another
   * session only at a COMMIT. Neither says where the process is NOW, only
   * where it has been, and the boot they were meant to interrupt is tens of
   * milliseconds long once the pg-boss schema is warm. A draft like that does
   * not fail loudly when it loses the race; it passes, as a duplicate of the
   * case above.
   *
   * So the test installs a pg-boss schema of its own, takes an ACCESS
   * EXCLUSIVE lock on its `queue` table BEFORE spawning anything, and holds
   * it. The worker then stops inside `startNotificationJobs()` and STAYS
   * there — `pg_locks` says so, with `granted = false`, before any signal is
   * sent, and the zero-queues assertion at the end says so again afterwards.
   * There is no window to miss and nothing to lose a race to.
   *
   * BOTH HALVES OF THAT ARE LOAD-BEARING, and this case has been wrong three
   * times for want of one or the other. Locking after the spawn left an
   * ordering where the worker booted through first and its own pollers were
   * what blocked — `granted = false` regardless, green run, nothing proved.
   * And `granted = false` on its own only says something was waiting, never
   * that it was the boot; the queue count is what distinguishes a worker
   * caught inside `start()` from one signalled after it finished. Measured
   * against `origin/main`'s worker.ts, this case fails six times out of six,
   * run on its own.
   *
   * WHERE IT PARKS THE WORKER, precisely, because the obvious guess is wrong
   * and a later reader will otherwise credit this case with more than it
   * does: the lock catches `PgBoss.start()` ITSELF, not `createQueue`.
   * `start()` calls `Manager.start()`, which calls `onCacheQueues()`, which
   * runs a `SELECT` over that same table (pg-boss 11.1.2, manager.js:54-77) —
   * confirmed by reading the blocked statement out of `pg_stat_activity`. So
   * the worker is suspended in pg-boss's own boot, which is the widest part of
   * the window and the right place to prove the HANDLER is armed.
   *
   * WHAT IT THEREFORE DOES NOT COVER: the `stopRequested` bail-out in
   * modules/notifications/worker.ts. `stop()` is a no-op that early (pg-boss
   * clears `#stopped` on the last line of `start()`), and `process.exit(0)`
   * gets there before the boot resumes, so this fixture cannot tell a worker
   * that bails out from one that carries on — measured, four runs each way,
   * zero queues declared either way. Reaching that difference needs a shutdown
   * slow enough for the boot to resume, which in production is Sentry's flush
   * and in this suite is nothing at all. Parked as
   * night/questions/OSO-667.md rather than faked here.
   *
   * The lock is held until the worker has EXITED, and released in the
   * `finally` — so the blocked statement does not outlive the case, and so
   * nothing about this case depends on how long a shutdown takes.
   *
   * Asserting the signal as well as the code is deliberate — `code` alone is
   * `null` both for "killed" and for a test that never waited long enough, and
   * only the signal separates them.
   */
  it("arms its SIGTERM handler before the boot, so a signal during boot exits 0", async () => {
    // The fixture: a pg-boss schema that already has the table the lock needs.
    // Installed by pg-boss itself, because only pg-boss knows that shape — and
    // in this case's own schema, so the lock cannot reach the worker the case
    // above is still using, and so this case does not depend on that one
    // having run.
    await admin.unsafe(`DROP SCHEMA IF EXISTS ${LOCK_SCHEMA} CASCADE`);
    const installer = new PgBoss({
      connectionString: process.env.DATABASE_ADMIN_URL!,
      schema: LOCK_SCHEMA,
      schedule: false,
    });
    // pg-boss is an EventEmitter, so an `error` it emits with nothing
    // listening is an UNCAUGHT EXCEPTION — it would kill the vitest worker
    // rather than fail this case. A connection blip on a loaded host is
    // exactly when that would happen, and exactly when it would be hardest to
    // read. Swallowed rather than reported: `start()` and `stop()` reject on
    // their own account, so a fixture that really failed still says so.
    installer.on("error", () => undefined);
    await installer.start();
    await installer.stop({ graceful: false });

    const locker = await admin.reserve();
    let worker: Spawned | null = null;

    try {
      // THE LOCK GOES ON BEFORE THE WORKER EXISTS. Taken after the spawn, this
      // case had an ordering in which the worker booted all the way through
      // first and its own pollers were what blocked — `blocked` flips true
      // either way, and the case silently becomes a duplicate of the one
      // above. There is no such ordering now: the table is locked before there
      // is a process to lock it against.
      await locker.unsafe("BEGIN");
      await locker.unsafe(
        `LOCK TABLE ${LOCK_SCHEMA}.queue IN ACCESS EXCLUSIVE MODE`,
      );

      const w = spawnWorker({ THETA_JOBS: "all", PGBOSS_SCHEMA: LOCK_SCHEMA });
      worker = w;

      // Wait for the worker to be PROVABLY stuck on it, rather than for a
      // length of time that is usually enough.
      const deadline = Date.now() + 30_000;
      let blocked = false;
      while (Date.now() < deadline && !w.exited() && !blocked) {
        const rows = await admin.unsafe(
          `SELECT count(*) > 0 AS blocked FROM pg_locks
            WHERE NOT granted AND relation = to_regclass('${LOCK_SCHEMA}.queue')`,
        );
        blocked = rows[0]!.blocked === true;
        if (!blocked) await new Promise((r) => setTimeout(r, 50));
      }
      expect(
        blocked,
        `the worker never reached the queue table:\n${w.output()}`,
      ).toBe(true);

      w.child.kill("SIGTERM");

      /**
       * WAITED FOR, NOT TIMED. This used to release the lock after a fixed
       * second, which is a flaky test written into a change about deleting
       * them: a worker that needs longer than that to run its handler — the
       * loaded runner this whole PR is about — would have the lock pulled out
       * from under it, resume its boot, declare all eight queues and fail the
       * assertion below with "the worker finished its boot before the signal".
       * `exited` is set by the `exit` event, which fires for the killed case
       * too, so waiting costs the unfixed path nothing.
       */
      const exit = await w.waitForExit(20_000);
      expect(exit, `no exit after SIGTERM:\n${w.output()}`).not.toBeNull();
      expect(exit!.signal, w.output()).toBeNull();
      expect(exit!.code, w.output()).toBe(0);

      /**
       * AND THE WORKER REALLY WAS CAUGHT BOOTING. Every `theta.*` queue row is
       * written by `createQueue`, which runs AFTER the `start()` this case
       * blocks — so a worker that had got through its boot before the signal
       * would have left eight rows here. Zero is the proof that the exit code
       * above is an answer about a booting process and not about a booted one,
       * which is the claim in this block's header and the one thing three
       * earlier drafts of this case each failed to establish.
       */
      // Read through the session HOLDING the lock: it is the only one that can
      // see that table right now, and counting before the lock is released is
      // what makes this a statement about a boot that never resumed rather
      // than one that had not resumed yet.
      const declared = await locker.unsafe(
        `SELECT count(*)::int AS n FROM ${LOCK_SCHEMA}.queue
          WHERE name LIKE 'theta.%'`,
      );
      expect(
        declared[0]!.n,
        `the worker finished its boot before the signal; this case proves nothing:\n${w.output()}`,
      ).toBe(0);
    } finally {
      if (worker && !worker.exited()) worker.child.kill("SIGKILL");
      await locker.unsafe("ROLLBACK").catch(() => undefined);
      locker.release();
      await admin.unsafe(`DROP SCHEMA IF EXISTS ${LOCK_SCHEMA} CASCADE`);
    }
  }, 90_000);

  it("exits non-zero when the queue will not open", async () => {
    // A closed port: pg refuses the connection, pg-boss's start() throws, and
    // the entry point has nothing left to do.
    const worker = spawnWorker({
      THETA_JOBS: "all",
      DATABASE_ADMIN_URL: "postgres://nobody:nobody@127.0.0.1:1/theta_nowhere",
    });

    try {
      const exit = await worker.waitForExit(45_000);
      expect(
        exit,
        `the worker did not exit; it must not sit idle:\n${worker.output()}`,
      ).not.toBeNull();
      expect(exit!.code, worker.output()).not.toBe(0);
      expect(worker.output()).toContain("queue failed to open");
    } finally {
      if (!worker.exited()) worker.child.kill("SIGKILL");
    }
  }, 60_000);

  // OSO-1450 stage 4: the Bunny migration's own Deployment is this entry point
  // with one flag. It works that queue only, and a typo refuses to start
  // rather than idling as a pod that looks healthy.
  it("refuses an unknown --queue", async () => {
    const typo = spawnWorker({ THETA_JOBS: "all" }, ["--queue=theta.bunny-migratoin"]);
    try {
      const exit = await typo.waitForExit(20_000);
      expect(exit?.code, typo.output()).toBe(1);
      expect(typo.output()).toContain("is not a queue");
    } finally {
      if (!typo.exited()) typo.child.kill("SIGKILL");
    }
  }, 30_000);

  /**
   * THE SPLIT ITSELF (review of #897, S2): "never delays a member's video"
   * rests on the members' worker never taking a migration job, and on the
   * migration worker taking nothing but those. Proved with real jobs in a
   * schema of its own: each worker is left until it has demonstrably worked
   * a queue it should, and the other queue's job must still be untouched.
   */
  it("the members' worker never takes a migration job, and --queue takes nothing else", async () => {
    await admin.unsafe(`DROP SCHEMA IF EXISTS ${SPLIT_SCHEMA} CASCADE`);
    const boss = new PgBoss({
      ...pgBossOptions({ work: false }),
      schema: SPLIT_SCHEMA,
      supervise: false,
    });
    boss.on("error", () => {});
    await boss.start();
    await boss.createQueue(QUEUES.groupRank);
    await boss.createQueue(QUEUES.bunnyMigration, QUEUE_OPTIONS[QUEUES.bunnyMigration]);
    const state = async (queue: string, id: string) =>
      (await boss.getJobById(queue, id))?.state ?? "missing";
    const until = async (done: () => Promise<boolean>) => {
      const deadline = Date.now() + 40_000;
      while (Date.now() < deadline && !(await done())) await new Promise((r) => setTimeout(r, 250));
    };
    const env = { THETA_JOBS: "all", PGBOSS_SCHEMA: SPLIT_SCHEMA };

    try {
      const migration = (await boss.send(QUEUES.bunnyMigration, { uploadId: 1, guid: "g" }))!;
      const rank = (await boss.send(QUEUES.groupRank, {}))!;

      const members = spawnWorker(env);
      try {
        await until(async () => (await state(QUEUES.groupRank, rank)) === "completed");
        expect(await state(QUEUES.groupRank, rank), members.output()).toBe("completed");
        // A pool fetches the moment it starts, before pg-boss's first poll
        // completed the rank job; a beat more is margin, not the proof.
        await new Promise((r) => setTimeout(r, 1_000));
        expect(await state(QUEUES.bunnyMigration, migration)).toBe("created");
        members.child.kill("SIGTERM");
        expect((await members.waitForExit(30_000))?.code, members.output()).toBe(0);
      } finally {
        if (!members.exited()) members.child.kill("SIGKILL");
      }

      const rank2 = (await boss.send(QUEUES.groupRank, {}))!;
      const dedicated = spawnWorker(env, ["--queue=theta.bunny-migration"]);
      try {
        // It takes the migration job (and, with no BUNNY_* here, fails it).
        await until(async () => (await state(QUEUES.bunnyMigration, migration)) !== "created");
        expect(await state(QUEUES.bunnyMigration, migration), dedicated.output()).not.toBe("created");
        expect(dedicated.output()).toContain("working theta.bunny-migration only");
        expect(await state(QUEUES.groupRank, rank2)).toBe("created");
        dedicated.child.kill("SIGTERM");
        expect((await dedicated.waitForExit(30_000))?.code, dedicated.output()).toBe(0);
      } finally {
        if (!dedicated.exited()) dedicated.child.kill("SIGKILL");
      }
    } finally {
      await boss.stop({ graceful: false });
      await admin.unsafe(`DROP SCHEMA IF EXISTS ${SPLIT_SCHEMA} CASCADE`);
    }
  }, 150_000);

  /** Review of #897, N2: a script waits on `status`, so its exit code must mean one thing each. */
  it("bunny-migration-main status exits 0 when done, 1 with rows left, 2 when it cannot tell", async () => {
    const bunnyEnv = {
      BUNNY_LIBRARY_ID: "1",
      BUNNY_STREAM_API_KEY: "k",
      BUNNY_READONLY_API_KEY: "r",
      BUNNY_CDN_HOST: "vz-test.b-cdn.net",
      BUNNY_TOKEN_KEY: "t",
      PGBOSS_SCHEMA: SPLIT_SCHEMA,
    };
    const status = async (env: Record<string, string> = {}) => {
      const cli = spawnEntry(migrationCli, { ...bunnyEnv, ...env }, ["status"]);
      try {
        return { exit: await cli.waitForExit(45_000), output: cli.output() };
      } finally {
        if (!cli.exited()) cli.child.kill("SIGKILL");
      }
    };

    await admin`UPDATE uploads SET host = 'local', external_id = NULL WHERE host = 'bunny'`;
    try {
      const done = await status();
      expect(done.exit?.code, done.output).toBe(0);

      await admin`
        INSERT INTO uploads (sha1, original_filename, url, filesize, scope_type, status, host, external_id)
        VALUES ('statusprobe', 'v.mov', 'bunny://statusprobe', 1, 'legacy', 'ready', 'bunny', 'statusprobe')`;
      const left = await status();
      expect(left.exit?.code, left.output).toBe(1);
      expect(left.output).toContain('"ready":1');

      const down = await status({
        DATABASE_ADMIN_URL: "postgres://nobody:nobody@127.0.0.1:1/theta_nowhere",
      });
      expect(down.exit?.code, down.output).toBe(2);
    } finally {
      await admin`DELETE FROM uploads WHERE external_id = 'statusprobe'`;
      await admin.unsafe(`DROP SCHEMA IF EXISTS ${SPLIT_SCHEMA} CASCADE`);
    }
  }, 150_000);
});

describe("the web entrypoint at THETA_JOBS=enqueue", () => {
  /**
   * THE HALF-SPLIT IS THE FAILURE MODE OF THIS WHOLE SLICE. `THETA_JOBS`
   * defaults to `all`, so a web process with the setting missing consumes every
   * queue itself — ffmpeg beside the event loop, exactly what the worker unit
   * exists to prevent — and nothing reports it: the deploy succeeds and the
   * site works. `redeploy-stage.sh` warns about it and the Kubernetes change
   * must set it on the existing web Deployment; this asserts the behaviour the
   * setting is supposed to buy.
   *
   * Three claims, and the third is the one with teeth.
   */
  it("declares every queue, installs no schedules, and consumes nothing", async () => {
    const schema = "pgboss_web_enqueue_test";
    const port = await freePort();
    const web = spawnEntry(webEntryPoint, {
      PGBOSS_SCHEMA: schema,
      THETA_JOBS: "enqueue",
      HOST: "127.0.0.1",
      PORT: String(port),
    });

    try {
      /**
       * Wait for all of them, not for the first one.
       *
       * This loop used to `break` on `queues > 0` and then assert `>= 8`, and
       * `createQueue` is called once per queue — so the poll could catch the
       * boot mid-loop, see 1 or 5, stop, and fail an assertion about a
       * process that was doing exactly the right thing a moment later.
       * Observed at 1 and at 5 on unrelated branches; a flaky gate is a gate
       * people learn to re-run rather than read.
       *
       * The bound is a named constant so the loop and the assertion cannot
       * drift apart again — waiting for one number and asserting another is
       * what the bug WAS.
       */
      const deadline = Date.now() + 30_000;
      let queues = 0;
      while (Date.now() < deadline && !web.exited()) {
        const rows = await admin
          .unsafe(
            `SELECT count(*) AS n FROM ${schema}.queue WHERE name LIKE 'theta.%'`,
          )
          .catch(() => null);
        if (rows) {
          queues = Number(rows[0]!.n);
          if (queues >= DECLARED_QUEUES) break;
        }
        await new Promise((r) => setTimeout(r, 250));
      }

      expect(web.exited(), web.output()).toBeNull();
      // (1) It DECLARES them, because the createQueue loop is outside
      // `if (work)`. pg-boss v10+ refuses a send to a queue that does not
      // exist, so without this the web process could not enqueue a transcode
      // at all, and boot order would suddenly matter.
      expect(queues, web.output()).toBeGreaterThanOrEqual(DECLARED_QUEUES);

      // (2) It installs NO cron schedules. Only a consumer may advance the
      // clock.
      const schedules = await admin.unsafe(
        `SELECT count(*) AS n FROM ${schema}.schedule`,
      );
      expect(Number(schedules[0]!.n), web.output()).toBe(0);

      // (3) It does not CONSUME. A job enqueued here is still waiting a few
      // seconds later — pg-boss polls every 2 s by default, so this window is
      // several poll cycles wide.
      await admin.unsafe(
        `INSERT INTO ${schema}.job (name, data) VALUES ('theta.digest', '{}'::jsonb)`,
      );
      await new Promise((r) => setTimeout(r, 6_000));
      const left = await admin.unsafe(
        `SELECT count(*) AS n FROM ${schema}.job WHERE name = 'theta.digest' AND state = 'created'`,
      );
      expect(Number(left[0]!.n), web.output()).toBe(1);

      web.child.kill("SIGTERM");
      await web.waitForExit(20_000);
    } finally {
      if (!web.exited()) web.child.kill("SIGKILL");
      await admin.unsafe(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    }
  }, 90_000);
});
