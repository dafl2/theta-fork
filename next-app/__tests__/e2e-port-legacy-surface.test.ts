import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import {
  DELETED_PROXY_RE,
  LEGACY_SURFACE_RE,
  stripComments,
} from "@/scripts/check-ratchets.mjs";

/**
 * THE PORT VERIFICATION SUITE MAY NOT REACH A DELETED ROUTE
 *
 * `e2e-port/` is the whole of the end-to-end coverage this port has, and
 * `redeploy-port-stage.sh` ends by telling the operator to run it to verify a
 * deploy. That makes it a GATE, not a nice-to-have — and a gate that cannot
 * log in verifies nothing.
 *
 * It could not log in. `helpers.ts#signIn`, shared by every spec here,
 * authenticated through `GET /session/csrf.json` and `POST /session`; the
 * cutover deleted both rewrites from `next.config.ts` and dropped `/session`
 * from `middleware.ts`'s `API_PREFIXES`. Playwright's `APIRequestContext`
 * sends a `Mozilla/5.0 (` user agent and no `Sec-Fetch-Dest`, so the
 * middleware classed it as a browser navigation, redirected it to `/login`,
 * and Playwright followed — which made `expect(res.status()).toBe(200)` PASS
 * and the next line die on `<!DOCTYPE` with a JSON syntax error, in a helper,
 * in all six specs at once.
 *
 * WHY THIS IS A TEST AND NOT ONLY A RATCHET. `scripts/check-ratchets.mjs`
 * treats the e2e suites as a printed NOTE rather than a build failure, because
 * `e2e/` legitimately drives the Discourse dev stack's own admin API and
 * always will. `e2e-port/` is the opposite case: it runs against the PORT
 * stage, where every deleted path is already gone, so a legacy path in here is
 * not debt scheduled for Step 4 — it is a broken deploy gate today. The rule
 * is IMPORTED from the checker rather than restated, so widening one widens
 * both.
 */
const E2E_PORT = join(__dirname, "..", "e2e-port");

function specs(): { name: string; code: string; raw: string }[] {
  return readdirSync(E2E_PORT)
    .filter((f) => f.endsWith(".ts"))
    .map((name) => {
      const raw = readFileSync(join(E2E_PORT, name), "utf8");
      // Comments are stripped for the same reason the ratchet strips them: the
      // history of this port lives in its comments, and "this WAS
      // /theta/events" is the most useful sentence in a migrated file.
      return { name, code: stripComments(raw), raw };
    });
}

describe("the e2e-port suite runs entirely on /api/v1", () => {
  it("finds the suite (a rename must not turn this into a vacuous pass)", () => {
    const names = specs().map((s) => s.name);
    expect(names).toContain("helpers.ts");
    expect(
      names.filter((n) => n.endsWith(".spec.ts")).length,
    ).toBeGreaterThanOrEqual(5);
  });

  it.each(specs().map((s) => s.name))(
    "%s reaches no deleted /theta/* route",
    (name) => {
      const { code } = specs().find((s) => s.name === name)!;
      expect(
        LEGACY_SURFACE_RE.test(code),
        `${name} names the deleted /theta/* surface in CODE. The port stage does ` +
          `not serve it and next.config.ts does not proxy it, so this spec ` +
          `cannot pass against the environment it exists to verify.`,
      ).toBe(false);
    },
  );

  it.each(specs().map((s) => s.name))(
    "%s reaches no deleted proxy path",
    (name) => {
      const { code } = specs().find((s) => s.name === name)!;
      expect(
        DELETED_PROXY_RE.test(code),
        `${name} fetches one of the non-/theta paths the cutover also deleted ` +
          `(/session*, /posts.json, /uploads.json, /notifications.json, ` +
          `/images/*, /u/*.json). This is the exact shape that broke signIn().`,
      ).toBe(false);
    },
  );

  it("signs in through POST /api/v1/sessions", () => {
    const helpers = specs().find((s) => s.name === "helpers.ts")!;
    expect(helpers.code).toContain("/sessions");
    expect(
      helpers.code.includes("csrf"),
      "there is no CSRF token on /api/v1: X-Theta-Client plus an Origin " +
        "allowlist replaced the double-submit cookie (D6), so a helper that " +
        "fetches a token is talking to a surface that no longer exists",
    ).toBe(false);
  });

  it("sends the X-Theta-Client header the web app sends", () => {
    /**
     * ACROSS THE WHOLE DIRECTORY, not just `helpers.ts`. The constant moved to
     * `auth-paths.ts` so `global-setup.ts` can read it without importing
     * `helpers.ts` (which pulls in `expect`, unavailable in a global setup),
     * and this assertion is about what the SUITE sends, not about which file
     * happens to hold the literal.
     */
    const appClientId = readFileSync(
      join(__dirname, "..", "lib", "api", "theta.ts"),
      "utf8",
    ).match(/clientId:\s*"([^"]+)"/)?.[1];

    expect(
      appClientId,
      "lib/api/theta.ts must declare a clientId",
    ).toBeTruthy();
    expect(
      specs().some((f) => f.raw.includes(`"${appClientId}"`)),
      `the suite must send the same X-Theta-Client as the app (${appClientId}) — ` +
        `that header is the CSRF defence, and a suite sending a different one ` +
        `exercises a request shape no browser produces`,
    ).toBe(true);
  });
});
