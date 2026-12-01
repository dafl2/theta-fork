/**
 * One-shot data step of the new-cluster move (src/db/cutover.ts). Runs as a
 * Kubernetes Job with the backend image, after the migrations, exactly once:
 *   node --experimental-strip-types src/db/cutover-main.ts
 */
import { config } from "../config.ts";
import { runNewClusterCutoverJob } from "./cutover.ts";

// Fail on the environment before the first statement: the production TLS and
// key-ring checks.
config();
// eslint-disable-next-line no-console
console.log(JSON.stringify(await runNewClusterCutoverJob()));
