import { test, expect, request as apiRequest } from "@playwright/test";
import {
  API,
  CLIENT_ID,
  dataOf,
  pageOf,
  signIn,
  TEST_EMAIL,
  TEST_PASSWORD,
  authPage,
} from "./helpers";

/**
 * The port stage runs the same Next.js frontend as stage.theta.dk against the
 * NEW Fastify backend and the migrated corpus. These specs are the answer to
 * "is the new backend actually serving this app correctly", so they lean on
 * real data rather than fixtures they created themselves.
 *
 * THE HEALTH CHECK CHANGED SHAPE. It used to be `GET /theta/groups?limit=1`
 * with "403 not_signed_in is a HEALTHY answer here: it proves the Fastify auth
 * ran" — a check whose whole signal was a refusal. `/api/v1/groups` is PUBLIC
 * now (§1.6 makes anonymous a viewer; the existence rule, not a session check,
 * is what keeps secret groups out), so that refusal is gone and asserting on
 * it would be asserting the old behaviour. `GET /api/v1/meta` is the honest
 * replacement: anonymous, cheap, and it answers with the running build.
 */

test("the backend is healthy and names its build", async ({ request }) => {
  const res = await request.get(`${API}/meta`);
  expect(
    res.status(),
    "GET /api/v1/meta is anonymous and must answer 200",
  ).toBe(200);

  const meta = await dataOf<{ version: string; build: string }>(
    res,
    "platform meta",
  );
  expect(
    meta.version,
    "the API major, matching the /api/v1 path segment",
  ).toBeTruthy();
  expect(meta.build, "the deploy's build identity").toBeTruthy();
});

test("the public group listing serves an anonymous caller", async ({
  request,
}) => {
  const res = await request.get(`${API}/groups?limit=1`);
  expect(
    res.status(),
    `${API}/groups: ${(await res.text()).slice(0, 200)}`,
  ).toBe(200);
  const { items } = await pageOf<{ id: number }>(res, "the group listing");
  expect(items.length, "the migrated corpus is not empty").toBeGreaterThan(0);
});

test("anonymous is redirected away from the feed", async ({ page }) => {
  await page.goto("/feed");
  await page.waitForLoadState("domcontentloaded");
  // Either bounced to login, or shown a signed-out shell — never signed-in chrome.
  const signedOut = page
    .getByRole("button", { name: /log ind/i })
    .or(page.getByRole("link", { name: /log ind/i }));
  await expect(signedOut.first()).toBeVisible({ timeout: 15000 });
});

test("the login form signs a real user in", async ({ page }) => {
  await page.goto("/login");
  await page.getByLabel("E-mail", { exact: true }).fill(TEST_EMAIL);
  await page.locator('input[autocomplete="current-password"]').fill(TEST_PASSWORD);
  await page.getByRole("button", { name: /log ind/i }).click();

  await page.waitForURL((u) => !u.pathname.startsWith("/login"), {
    timeout: 30000,
  });
  // The signed-in chrome replaces the "Log ind" button.
  await expect(page.getByRole("button", { name: /log ind/i })).toHaveCount(0, {
    timeout: 15000,
  });
});

test("the feed renders real migrated content", async ({ page }) => {
  // `authPage` puts the run's saved `_t` cookie into the page's own jar. It
  // has to happen BEFORE the goto: cookies added afterwards do not
  // retroactively authenticate the document that navigation already fetched.
  await authPage(page);
  await page.goto("/feed");
  await page.waitForLoadState("networkidle");

  // The seeded account is joined to the 8 busiest groups, so the sidebar must
  // list groups and the feed must show at least one post from one of them.
  await expect(
    page.getByText("Grupper", { exact: false }).first(),
  ).toBeVisible();
  await expect(
    page.getByText(/Grønne Nabofællesskaber|Albumklubben/).first(),
  ).toBeVisible({ timeout: 20000 });
});

/**
 * SIGNING OUT IS A ROUTE NOW, and it is the other half of `signIn`.
 *
 * `DELETE /api/v1/sessions/current` is `viewerScoped` and answers 204 even
 * with no session — a logout that 401s when the session has already expired is
 * a logout button that fails exactly when it is most needed. It still carries
 * the `X-Theta-Client` requirement, because a cross-site forced logout is a
 * real if petty nuisance, so this also pins the one mutation whose refusal
 * would otherwise look like a working sign-out.
 */
test("signing out revokes the session", async () => {
  // A DEDICATED session, deliberately not the shared one: this test destroys
  // the session it uses, and the shared context is handed to every other API
  // test in the run. Signing in here is one of the three sign-ins the D19
  // budget is spent on, and it is spent on the test that cannot avoid it.
  const request = await apiRequest.newContext({
    baseURL: process.env.PORT_E2E_BASE_URL ?? "https://stage.theta.dk",
    ignoreHTTPSErrors: true,
  });
  await signIn(request);

  const out = await request.delete(`${API}/sessions/current`, {
    headers: { "x-theta-client": CLIENT_ID },
  });
  expect(out.status(), "sign out answers 204").toBe(204);

  const me = await request.get(`${API}/me`);
  expect(
    me.status(),
    "GET /me is viewer-scoped and answers 200 when signed out",
  ).toBe(200);
  const doc = await dataOf<unknown>(me, "GET /me after sign out");
  expect(
    doc,
    "…with a null document, because there is no viewer any more",
  ).toBeNull();
});
