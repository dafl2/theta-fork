import { defineConfig, devices } from "@playwright/test";

/**
 * E2E for the PORT STAGE — the same frontend running against the new Fastify
 * backend. Separate from playwright.config.ts, whose global-setup drives the
 * Discourse admin API and cannot work here.
 *
 * Defaults to the DEPLOYED stage over HTTPS. It must be https: the backend runs
 * with COOKIE_SECURE=1, so the session and CSRF cookies are marked Secure and a
 * plain-http://127.0.0.1 base URL silently cannot authenticate (every signed-in
 * spec fails with BAD CSRF). Override with PORT_E2E_BASE_URL only for another
 * https origin.
 */
export default defineConfig({
  testDir: "./e2e-port",
  // Signs in ONCE and saves the session; see e2e-port/global-setup.ts (D19).
  globalSetup: "./e2e-port/global-setup.ts",
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 2 : 0,
  reporter: [
    ["list"],
    ["html", { open: "never", outputFolder: "playwright-report-port" }],
  ],
  timeout: 60_000,
  use: {
    baseURL: process.env.PORT_E2E_BASE_URL ?? "https://stage.theta.dk",
    trace: "on-first-retry",
    ignoreHTTPSErrors: true,
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
