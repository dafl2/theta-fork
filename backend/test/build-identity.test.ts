import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { platformInfo } from "../src/modules/discovery/platform-info.ts";

/**
 * Which build is running — OSO-428.
 *
 * `GET /api/v1/meta` answers `release: {version, commit, builtAt}` and the Om
 * page renders it as "0.8.<commit> · Bygget <date>". On app.theta.dk it read
 * "0.2" and "Bygget ukendt" for every image the Jenkins job has ever pushed,
 * beside a frontend row that got both right.
 *
 * NOTHING WAS WRONG WITH THE ROUTE, THE SCHEMA OR THE READER. `platformInfo()`
 * takes `THETA_BUILD_COMMIT` / `THETA_BUILD_DATE` and falls back to
 * `build_info.json`, which `redeploy-stage.sh` writes next to the checkout —
 * which is why the stage says the right thing. An image has no such checkout
 * and the container build set neither variable, so all three sources were
 * empty and `null` was the honest answer.
 *
 * The fix is two build args, so the two halves of it are asserted here: the
 * reader's precedence (a unit test), and the wiring that feeds it (a file
 * test, in the spirit of `chokepoint.test.ts` — a convention with no teeth is
 * a convention that comes back).
 */

const REPO = join(import.meta.dirname, "..");

afterEach(() => {
  delete process.env.THETA_BUILD_COMMIT;
  delete process.env.THETA_BUILD_DATE;
  delete process.env.THETA_VERSION;
});

describe("platformInfo", () => {
  it("takes the commit and the build date from the environment", () => {
    process.env.THETA_BUILD_COMMIT = "abc1234";
    process.env.THETA_BUILD_DATE = "2026-08-24T13:43:35Z";

    expect(platformInfo().commit).toBe("abc1234");
    expect(platformInfo().built_at).toBe("2026-08-24T13:43:35Z");
  });

  /**
   * The container build declares both args with an empty default, so an image
   * built without them carries `THETA_BUILD_COMMIT=""`. An empty string must
   * behave like an absent one — otherwise `release.commit` is `""` and the Om
   * page renders "0.2." with a trailing dot instead of falling back.
   */
  it("treats an empty variable as absent rather than as a commit", () => {
    process.env.THETA_BUILD_COMMIT = "";
    process.env.THETA_BUILD_DATE = "";

    expect(platformInfo().commit).toBeNull();
    expect(platformInfo().built_at).toBeNull();
  });
});

describe("the container image carries its own identity", () => {
  const containerfile = readFileSync(join(REPO, "Containerfile"), "utf8");
  const jenkinsfile = readFileSync(join(REPO, "Jenkinsfile.build-image"), "utf8");

  it("declares the two build args and maps them onto what the route reads", () => {
    expect(containerfile).toMatch(/^ARG BUILD_COMMIT=/m);
    expect(containerfile).toMatch(/^ARG BUILD_DATE=/m);
    // The names `platformInfo()` actually reads. A rename on either side that
    // does not travel with the other is the whole bug, again.
    expect(containerfile).toMatch(/THETA_BUILD_COMMIT=\$BUILD_COMMIT/);
    expect(containerfile).toMatch(/THETA_BUILD_DATE=\$BUILD_DATE/);
  });

  it("passes both from the build job, which computed one and only echoed it", () => {
    expect(jenkinsfile).toMatch(/--build-arg BUILD_COMMIT=\$\{BUILD_COMMIT\}/);
    expect(jenkinsfile).toMatch(/--build-arg BUILD_DATE=\$\{BUILD_DATE\}/);
    expect(jenkinsfile).toMatch(/BUILD_DATE=\$\(date -u /);
  });
});
