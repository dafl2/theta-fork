/**
 * The Bunny migration's operator commands (OSO-1450 stage 4), run in any pod
 * of the backend image — the steps are in theta-internal/port/self-hosted-video-rollout.md:
 *
 *   node --experimental-strip-types src/bunny-migration-main.ts enqueue <uploadId>...   # the canary
 *   node --experimental-strip-types src/bunny-migration-main.ts enqueue --limit 20
 *   node --experimental-strip-types src/bunny-migration-main.ts enqueue --all           # every row
 *   node --experimental-strip-types src/bunny-migration-main.ts status
 *
 * `enqueue` puts jobs on `theta.bunny-migration`; the work itself is the
 * dedicated worker (`src/worker.ts --queue=theta.bunny-migration`). A row
 * whose job is still pending is not enqueued twice (the queue is `exclusive`).
 *
 * `status` prints what is left and the queue's counts. Exit codes, so a script
 * can wait on it: 0 nothing left on Bunny, 1 rows left, 2 it could not tell
 * (an error, e.g. the database is down).
 */
import { config } from "./config.ts";
import { QUEUES, startNotificationJobs, stopNotificationJobs } from "./modules/notifications/index.ts";
import {
  bunnyMigrationStatus,
  enqueueBunnyMigration,
  parseEnqueueArgs,
} from "./modules/uploads/bunny-migration.ts";

const USAGE = "usage: bunny-migration-main.ts enqueue <uploadId>... | --limit N | --all ; status";

async function main(argv: readonly string[]): Promise<number> {
  const [command, ...args] = argv;
  if (!config().bunny) {
    // eslint-disable-next-line no-console
    console.error("[bunny-migration] the five BUNNY_* settings are not set here");
    return 2;
  }
  const options = command === "enqueue" ? parseEnqueueArgs(args) : null;
  if ((command !== "enqueue" && command !== "status") || (command === "enqueue" && !options)) {
    // eslint-disable-next-line no-console
    console.error(USAGE);
    return 2;
  }

  const boss = await startNotificationJobs({ work: false });
  try {
    if (command === "enqueue") {
      const { sent, waiting, reaping } = await enqueueBunnyMigration(options!);
      // eslint-disable-next-line no-console
      console.log(JSON.stringify({ sent: sent.length, sentIds: sent, waiting, reaping }));
      return 0;
    }
    const left = await bunnyMigrationStatus();
    const queue = await boss.getQueueStats(QUEUES.bunnyMigration);
    const remaining = left.ready!.length + left.processing!.length + left.failed!.length;
    // eslint-disable-next-line no-console
    console.log(
      JSON.stringify({
        left: Object.fromEntries(Object.entries(left).map(([s, ids]) => [s, ids.length])),
        ids: left,
        queue: { queued: queue.queuedCount, active: queue.activeCount },
      }),
    );
    return remaining > 0 ? 1 : 0;
  } finally {
    await stopNotificationJobs();
  }
}

let code = 2;
try {
  code = await main(process.argv.slice(2));
} catch (err) {
  // eslint-disable-next-line no-console
  console.error("[bunny-migration] failed:", err);
}
process.exit(code);
