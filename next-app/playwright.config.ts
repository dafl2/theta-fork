import { defineConfig, devices } from "@playwright/test";

/**
 * E2E FOR THE APP'S SCREENS, against the Next app and the /api/v1 backend
 * behind it.
 *
 * NO `globalSetup` ANY MORE. It existed to raise Discourse's login rate limits
 * and to allow duplicate topic titles, both through
 * `PUT /admin/site_settings/{key}.json` on the dev stack. `/api/v1` has no
 * admin surface for a test to reconfigure the server through, and neither
 * setting has an equivalent: the login limit is not negotiable (the fixtures
 * answer it by signing in ONCE per worker — see `seedApi`), and duplicate
 * titles were never a constraint here, since a post's title is a nullable
 * column rather than a unique topic.
 *
 * `globalTeardown` stays, doing the one thing the new contract still permits:
 * deleting the groups this suite created. It cannot delete accounts, because
 * nothing can — see the file for why that is stated rather than worked around.
 *
 * BASE URL. `E2E_BASE_URL` must point at an origin where the SESSION COOKIE
 * STICKS: the backend sets it `Secure` wherever `COOKIE_SECURE=1`, and a Secure
 * cookie on a plain http:// origin is dropped silently, which surfaces as every
 * signed-in spec failing as though the password were wrong.
 */
export default defineConfig({
  globalTeardown: "./e2e/global-teardown.ts",
  testDir: "./e2e",
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: 1,
  reporter: "html",
  timeout: 60_000,
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3000",
    trace: "on-first-retry",
    ignoreHTTPSErrors: true,
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
});
