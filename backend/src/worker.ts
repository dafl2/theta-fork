import { config } from "./config.ts";
import { startKeyProviderProbe } from "./crypto/dm/kek.ts";
import { renderMetrics, startRuntimeMetrics } from "./lib/metrics.ts";
import { startMetricsServer } from "./lib/metrics-server.ts";
import { startOutboundMetrics } from "./lib/outbound-metrics.ts";
import { closeEmailTransport, selectTransport } from "./modules/mail/index.ts";
import {
  QUEUES,
  startNotificationJobs,
  stopNotificationJobs,
  type QueueName,
} from "./modules/notifications/index.ts";
import { reportError, startErrorTracking, stopErrorTracking } from "./sentry.ts";

/**
 * The worker entry point — no server, no routes, no port.
 *
 * Run with:
 *   node --experimental-strip-types src/worker.ts
 * (or `pnpm start:worker`; `pnpm dev:worker` is the same thing with --watch).
 *
 * This is `src/index.ts`'s middle third and nothing else. It is the SAME
 * codebase, the SAME image and the SAME handler table as the web process —
 * only the entrypoint differs. There is no build step in this service, so
 * "same image, different entrypoint" is literally true: the entrypoint is a
 * path.
 *
 * A separate process (decision D7, theta-internal/port/media-pipeline.md §4.3).
 * Video transcoding is about to land on `theta.transcode`, and ffmpeg must
 * never compete with the API's event loop for this box's four cores. `nice`
 * biases the scheduler; it does not give the API a floor, and it does nothing
 * at all about the 200–400 MB of RSS a 1080p x264 run adds to a process that
 * is also holding a connection pool and a request queue. A separate process
 * with its OWN memory limit (`MemoryMax=` on stage, a container limit in
 * Kubernetes) is the only version of "the API always wins" that is enforced
 * rather than hoped for.
 *
 * It takes over EVERY queue, not just transcoding, because `HANDLERS` is one
 * table: push delivery, the bundled email sender, the hourly digest, event
 * reminders, temp-ban expiry, the member snapshot and the broadcast fan-out
 * all move here. That is the point — it makes the API process purely a web
 * process.
 *
 * WHO CONSUMES, AND HOW THE SPLIT IS CONFIGURED. There is NO new setting.
 * `THETA_JOBS` (config.ts, `all | enqueue | off`) already means exactly this:
 *
 *   Web    (src/index.ts)   THETA_JOBS=enqueue   declares queues, never works
 *   Worker (this file)      THETA_JOBS=all       declares queues AND works
 *
 * Both processes run the `createQueue` loop inside `startNotificationJobs`,
 * because it sits outside the `if (work)` — pg-boss v10+ refuses a `send` to a
 * queue that does not exist, so this is what lets the web process enqueue
 * `theta.transcode` while never consuming it. Boot order does not matter and
 * neither process depends on the other having started.
 *
 * THE HAZARD IS `THETA_JOBS`'s DEFAULT: it is `all`. Standing up this unit
 * without also setting `THETA_JOBS=enqueue` on the API leaves BOTH processes
 * consuming — ffmpeg runs beside the event loop anyway and the deploy reports
 * success. `redeploy-stage.sh` has a preflight for precisely that; in
 * Kubernetes it is a required edit to the existing web Deployment.
 */

const cfg = config();

/**
 * `--queue=<name>`: a DEDICATED worker that works that one queue and nothing
 * else (`DEDICATED_QUEUES` in modules/notifications/worker.ts), schedules
 * nothing and reports none of the shared gauges. The Bunny migration's own
 * Deployment (OSO-1450 stage 4) is this file with
 * `--queue=theta.bunny-migration`. Unknown names refuse to start: a typo
 * would otherwise be a pod that idles forever.
 */
const queueArg = process.argv.find((a) => a.startsWith("--queue="))?.slice("--queue=".length);
const only = queueArg as QueueName | undefined;
if (only && !(Object.values(QUEUES) as string[]).includes(only)) {
  // eslint-disable-next-line no-console
  console.error(`[theta-worker] --queue=${only} is not a queue`);
  process.exit(1);
}

/**
 * Before anything else opens: this process has no HTTP surface, so an event
 * sent from here is the ONLY way a failure in it becomes visible without
 * somebody reading pod logs. A no-op without SENTRY_DSN — see src/sentry.ts.
 */
const errorTracking = startErrorTracking("worker");

// The scrape endpoint (latency, queue waits, runtime, DM counters — see
// src/lib/metrics.ts) and the once-a-minute OpenBao probe behind the "backend
// cannot reach OpenBao" alert. Both are no-ops by default (METRICS_PORT=0,
// local provider): nothing collects or subscribes without a scraper.
if (cfg.METRICS_PORT > 0) {
  startRuntimeMetrics();
  startOutboundMetrics();
  startMetricsServer(cfg.METRICS_PORT, renderMetrics);
}
startKeyProviderProbe();

/**
 * Set by the FIRST signal, and read in two places — `shutdown()` below and the
 * boot's `catch`. A shutdown is not restartable, so a second signal has
 * nothing to add.
 */
let shuttingDown = false;

/**
 * `stopNotificationJobs()` is `boss.stop({ graceful: true })`: pg-boss stops
 * fetching and lets the job in flight finish. That is what makes a rolling
 * restart safe, and it is why the Kubernetes grace period for this Deployment
 * is minutes rather than the default thirty seconds — a transcode in progress
 * is 20–40 s of wall clock for a 60 s clip.
 *
 * SAFE ON A WORKER THAT HAS NOT FINISHED BOOTING, which is what lets the
 * handlers be armed below rather than after the boot. Neither the mail
 * transport nor Sentry minds being closed before it was used, and
 * `stopNotificationJobs()` both holds the queue instance from the moment it is
 * CONSTRUCTED and records that a stop was asked for, so a boot still inside
 * pg-boss's own `start()` ends without ever beginning to consume. Arming these
 * handlers earlier without that would only have moved the abandoned job from
 * "killed by signal" to "reported as a clean drain" — see the notes on
 * `starting` and `stopRequested` in modules/notifications/worker.ts.
 */
async function shutdown(signal: string): Promise<void> {
  /**
   * ONE SHUTDOWN, however many signals arrive. Armed this early, this handler
   * now catches the SIGINT-then-SIGTERM a terminal sends and the second
   * SIGTERM systemd sends after `TimeoutStopSec`; two concurrent runs of the
   * body below would race two `process.exit`es with different codes and the
   * second `stopNotificationJobs()` would find the queue already taken away.
   */
  if (shuttingDown) return;
  shuttingDown = true;
  // eslint-disable-next-line no-console
  console.log(`[theta-worker] ${signal}: finishing the job in flight`);
  try {
    await stopNotificationJobs();
    await closeEmailTransport();
    await stopErrorTracking();
    process.exit(0);
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error("[theta-worker] shutdown failed", err);
    reportError(err, { where: "worker-shutdown" });
    await stopErrorTracking();
    process.exit(1);
  }
}

/**
 * ARMED BEFORE THE BOOT, NOT AFTER IT — OSO-667.
 *
 * Node's DEFAULT action for SIGTERM is to terminate the process, and it
 * applies until the listener exists. These two lines used to sit at the
 * bottom of this file, below `await startNotificationJobs()` — so for the
 * whole of the boot (pg-boss's own migration, eight `createQueue`s, eight
 * `work()`s, four `schedule()`s and the `unschedule` sweep: seconds on a
 * loaded box) a SIGTERM killed the worker outright instead of shutting it
 * down. `waitpid` then reports no exit code and the signal that did it, which
 * is what `expected null to be +0` in test/worker-entrypoint.test.ts was: the
 * test observed the last schedule row landing in the database and signalled a
 * process that was three statements short of being able to hear it.
 *
 * It is not only a test's problem. A rolling restart signals every pod it
 * replaces, and one signalled inside its own boot window died hard: pg-boss
 * never ran `stop({ graceful: true })`, so a job it had already fetched stayed
 * `active` until its expiry rather than finishing or being released. Moving
 * these two lines is only HALF of fixing that — the other half is that
 * `stopNotificationJobs()` used to no-op for the whole of the same window, so
 * see the note on `starting` in modules/notifications/worker.ts before
 * believing this one.
 *
 * Registration is synchronous and runs before this module's first `await`, so
 * anything the worker has managed to say or write by the time you see it —
 * including the line below — is proof the handlers are installed.
 */
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("SIGINT", () => void shutdown("SIGINT"));

// eslint-disable-next-line no-console
console.log(
  `[theta-worker] error tracking ${errorTracking ? `enabled (${cfg.sentry?.environment})` : "off (no SENTRY_DSN)"}`,
);

/**
 * `THETA_JOBS` gates the WEB process. It does not gate this one: a worker that
 * does not work is not a worker, and a unit that silently idles because an env
 * file said `enqueue` is the single most expensive failure this split can have
 * (every video upload stuck at status='processing', every composer spinning,
 * nothing in any log). So the value is reported and then ignored.
 */
if (cfg.THETA_JOBS !== "all") {
  // eslint-disable-next-line no-console
  console.warn(
    `[theta-worker] THETA_JOBS=${cfg.THETA_JOBS}; the worker consumes regardless. ` +
      "That setting gates the WEB process — set THETA_JOBS=enqueue there, and " +
      "THETA_JOBS=all here, or both processes consume.",
  );
}

// Say, once, at boot, what will happen to an email — this process is the one
// that sends them now, so this line moved here with the mail queue.
// eslint-disable-next-line no-console
console.log(
  `[theta-worker] mail ${cfg.THETA_EMAILS_ENABLED ? "enabled" : "DISABLED"} ` +
    `via ${selectTransport().reason}; links -> ${cfg.frontendUrl}`,
);

try {
  await startNotificationJobs(only ? { work: true, schedule: false, only } : { work: true, schedule: true });
  // eslint-disable-next-line no-console
  console.log(
    only
      ? `[theta-worker] queue open; working ${only} only`
      : "[theta-worker] queue open; working every queue and scheduling",
  );
} catch (err) {
  /**
   * NOT WHAT index.ts DOES, AND THE DIFFERENCE IS THE WHOLE POINT.
   *
   * There, a queue that will not open is "loud, not fatal": reads and writes
   * keep working and only deferred delivery is lost, so taking the API down
   * over it would be a worse outcome than running without a queue.
   *
   * HERE there is nothing else to do. A worker that logs an error and then
   * sits idle is the worst available outcome, so the process EXITS NON-ZERO
   * and lets systemd (`Restart=on-failure`) or the kubelet
   * (`restartPolicy: Always`) restart it. That non-zero exit is also the
   * entire liveness story for this process — it binds no port, so there are
   * no HTTP probes to fall back on.
   */
  /**
   * UNLESS WE ASKED IT TO STOP — OSO-667. `shutdown()` can now run while this
   * module is suspended inside `await startNotificationJobs()`, and a boot
   * that is stopped mid-flight throws: on purpose when it notices the stop
   * itself, and incidentally when the closing pool takes its next statement
   * out. Either way the throw is the boot noticing it was stopped, not a queue
   * that would not open, and answering it with `exit 1` would record a clean
   * drain as a crash for `Restart=on-failure` to answer. `shutdown()` owns the
   * exit code here. It is also what keeps the line above honest: the only way
   * past it is a boot that really finished.
   */
  if (!shuttingDown) {
    // eslint-disable-next-line no-console
    console.error("[theta-worker] queue failed to open", err);
    reportError(err, { where: "worker-boot" });
    await stopErrorTracking();
    process.exit(1);
  }
}
