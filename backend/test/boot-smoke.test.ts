import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { describe, expect, it } from "vitest";

/**
 * THE BOOT SMOKE TEST — the one thing typecheck and vitest are both blind to
 *
 * This starts the service THE WAY PRODUCTION STARTS IT — `node
 * --experimental-strip-types src/index.ts`, which is exactly what `pnpm start`
 * runs — against the real database, and asserts it answers `/health`.
 *
 * WHY IT EXISTS. Twice during the port a TypeScript PARAMETER PROPERTY
 * (`constructor(private readonly x: T)`) reached the tree, in
 * `modules/notifications/worker.ts` and in `modules/uploads/store.ts`. It is
 * the one piece of TS syntax that EMITS code rather than being erased, so
 * `tsc --noEmit` is happy, the whole vitest suite is green — and the real
 * loader throws `ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX` at import time and the
 * PROCESS NEVER BOOTS. Both were found by hand, by running the binary; the
 * second one (U10) says in as many words that the suite needs this test before
 * cutover. Enums and namespaces fail the same way, and so does anything a
 * future dependency drags in.
 *
 * `buildServer()` + `app.inject()` cannot catch it: vitest transpiles, so the
 * suite never asks the real loader to parse anything. The only way to test
 * "does it boot" is to boot it.
 *
 * It is deliberately ONE assertion. This is not where behaviour is tested;
 * it is where "the artefact we ship starts" is tested.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.resolve(here, "..");
const entryPoint = path.join(backendRoot, "src", "index.ts");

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

describe("the service boots under the real loader", () => {
  it("starts with `node --experimental-strip-types` and answers /health", async () => {
    const port = await freePort();

    /**
     * NODE_ENV=production on purpose: it is the configuration the deployed
     * process actually parses, including the guards in `config()` that only
     * fire there. THETA_JOBS=off keeps pg-boss out of the test database — the
     * queue is the entry point's job and starting it here would install a cron
     * schedule on a database that is about to be dropped.
     */
    const child = spawn(
      process.execPath,
      ["--experimental-strip-types", entryPoint],
      {
        cwd: backendRoot,
        env: {
          ...process.env,
          NODE_ENV: "production",
          THETA_MASTER_KEYS: `k1:${Buffer.alloc(32, 0x42).toString("base64")}`,
          THETA_ACTIVE_KEY_ID: "k1",
          // The test Postgres has no TLS; production refuses this without the flag.
          DATABASE_TLS_DISABLED: "1",
          // Production refuses the local DM key provider (config.ts). Nothing here
          // asks for a DM key, so an OpenBao that never answers is enough.
          DM_KEY_PROVIDER: "openbao",
          OPENBAO_ADDR: "http://127.0.0.1:1",
          HOST: "127.0.0.1",
          PORT: String(port),
          THETA_JOBS: "off",
          LOG_LEVEL: "silent",
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );

    // Kept so a failure says WHY the process never came up, instead of just
    // "timed out".
    let output = "";
    child.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
    child.stderr.on("data", (chunk: Buffer) => (output += chunk.toString()));

    let exited: { code: number | null; signal: string | null } | null = null;
    child.on("exit", (code, signal) => (exited = { code, signal }));

    try {
      const deadline = Date.now() + 25_000;
      let status: number | null = null;
      let body: unknown = null;

      while (Date.now() < deadline) {
        if (exited) break;
        try {
          const res = await fetch(`http://127.0.0.1:${port}/health`);
          status = res.status;
          body = await res.json();
          break;
        } catch {
          // Not listening yet.
          await new Promise((r) => setTimeout(r, 200));
        }
      }

      expect(
        exited,
        `the process exited before it listened:\n${output}`,
      ).toBeNull();
      expect(status, `no answer from /health:\n${output}`).toBe(200);
      expect(body).toMatchObject({ status: "ok", database: "ok" });
    } finally {
      child.kill("SIGTERM");
      // Give the SIGTERM handler its orderly shutdown, then insist.
      await new Promise((resolve) => {
        const timer = setTimeout(() => {
          child.kill("SIGKILL");
          resolve(null);
        }, 5_000);
        child.on("exit", () => {
          clearTimeout(timer);
          resolve(null);
        });
      });
    }
  }, 45_000);
});
