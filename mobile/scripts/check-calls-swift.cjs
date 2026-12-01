/**
 * The calls module's Swift Core (ios/Core) tested on Linux in Docker: a local
 * gate, not run in Actions (R14). Passes swift's exit code through. From mobile/:
 *
 *   node scripts/check-calls-swift.cjs
 */
const { spawnSync } = require("child_process");
const path = require("path");

const mod = path.resolve("modules/theta-calls");
const r = spawnSync(
  "docker",
  ["run", "--rm", "-v", `${mod}:/m`, "-w", "/m/swift-tests", "swift:6.2.4-bookworm", "swift", "test"],
  { stdio: "inherit" },
);
process.exit(r.status ?? 1);
