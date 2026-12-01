/**
 * DM encryption one-shots (src/db/dm-jobs.ts), on DATABASE_ADMIN_URL:
 *
 *   node --experimental-strip-types src/db/dm-jobs-main.ts backfill     # once, Release A (Job theta-dm-backfill)
 *   node --experimental-strip-types src/db/dm-jobs-main.ts rewrap       # monthly (CronJob theta-dm-rewrap)
 *   node --experimental-strip-types src/db/dm-jobs-main.ts placeholder  # dev boxes (sync-from-stage.sh)
 *
 * Exits 1 when DM text is left in plaintext, so a Job that did not finish
 * the promise fails visibly.
 */
import { config } from "../config.ts";
import { notificationsRepo } from "../data/index.ts";
import { runDmBackfill, runDmPlaceholder, runDmRewrap } from "./dm-jobs.ts";

config();
const command = process.argv[2];
let exitCode = 0;
try {
  if (command === "backfill" || command === "placeholder") {
    const report = command === "backfill" ? await runDmBackfill() : await runDmPlaceholder();
    // eslint-disable-next-line no-console
    console.log(JSON.stringify(report));
    const left = Object.values(report.plaintextLeft).reduce((sum, n) => sum + n, 0);
    if (left > 0) {
      // eslint-disable-next-line no-console
      console.error(`[dm-${command}] ${left} DM fields are still plaintext`);
      exitCode = 1;
    }
  } else if (command === "rewrap") {
    // eslint-disable-next-line no-console
    console.log(JSON.stringify(await runDmRewrap()));
  } else {
    // eslint-disable-next-line no-console
    console.error("usage: dm-jobs-main.ts backfill|rewrap|placeholder");
    exitCode = 1;
  }
} finally {
  await notificationsRepo.closeSystemData();
}
process.exit(exitCode);
