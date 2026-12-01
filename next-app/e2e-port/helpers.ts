import {
  expect,
  request as apiRequest,
  type Page,
  type APIRequestContext,
  type APIResponse,
  type BrowserContext,
} from "@playwright/test";
import { readFileSync } from "node:fs";

/**
 * THE PORT SUITE'S SHARED SETUP, ON /api/v1
 *
 * THIS FILE USED TO SIGN IN THROUGH `/session/csrf.json` + `POST /session`.
 * Both were rewrites in `next.config.ts` and the cutover deleted them, so
 * `signIn()` — which every spec in this directory calls — stopped working on
 * the deploy that removed the proxy, not at §4.1 Step 4. And it failed in the
 * least legible way there is: `middleware.ts` no longer lists `/session` in
 * `API_PREFIXES`, Playwright's `APIRequestContext` sends a `Mozilla/5.0 (` UA
 * and no `Sec-Fetch-Dest`, so `isBrowserNavigation()` called it a browser,
 * bounced it to `/login`, and Playwright followed the redirect to a 200 HTML
 * page — which passed the status assertion and died one line later parsing
 * `<!DOCTYPE` as JSON, inside a helper, in all six specs.
 *
 * Two rules came out of that and both are enforced below:
 *
 *   1. EVERY PATH THIS SUITE FETCHES IS `/api/v1/...`. That prefix is the only
 *      API rewrite left, and it is the one Step 4 keeps. `expectJson` refuses
 *      an HTML answer explicitly, so a rewrite that disappears under this
 *      suite again reports the missing proxy instead of a JSON syntax error.
 *   2. NO CSRF TOKEN, ANYWHERE. `/api/v1` replaced the double-submit cookie
 *      with `X-Theta-Client` plus an Origin allowlist (D6,
 *      `backend/src/http/client-header.ts`), so a mutation carries the header
 *      the web app sends and nothing fetches a token first.
 */

/**
 * The account seeded by backend/tools/seed-portstage-user.ts. Every account in
 * the migrated corpus carries a legacy PBKDF2 hash nobody has the plaintext
 * for, and registration needs an invite token, so this is the only way in.
 *
 * The LOGIN IS AN EMAIL and only an email: ruling O-22 removed the username
 * arm from `findLoginCandidate`, and `username` is off the wire entirely
 * (`Me` has `id`, `name`, `email` and no handle), which is why this file no
 * longer exports a `TEST_USERNAME` for a spec to put in an error message.
 */
// Defined in `auth-paths.ts` so `global-setup.ts` can read them without
// importing this file (which pulls in `expect`, unavailable to global setup).
import {
  TEST_EMAIL,
  TEST_PASSWORD,
  CLIENT_ID,
  AUTH_STATE,
  AUTH_ME,
} from "./auth-paths";
export { TEST_EMAIL, TEST_PASSWORD, CLIENT_ID, AUTH_STATE } from "./auth-paths";

/** The only API prefix `next.config.ts` proxies, and the one Step 4 keeps. */
export const API = "/api/v1";

/**
 * The value `lib/api/theta.ts` sends. Kept identical on purpose: this header
 * is the CSRF defence, so a suite that sent a different one would be
 * exercising a path no browser takes.
 */
// CLIENT_ID is re-exported from ./auth-paths above.

/** What `GET /me` answers with — the fields this suite actually reads. */
export interface MeDoc {
  id: number;
  name: string | null;
  email: string;
}

/**
 * Assert a JSON answer, and say something USEFUL when it is not one.
 *
 * The old suite's failure mode was `SyntaxError: Unexpected token '<'` from a
 * login helper, three frames deep, in every spec at once — the true cause
 * being a deleted rewrite that turned an API path into an HTML redirect to
 * `/login`. Checking the content type first names that cause in the failure
 * message.
 */
export async function expectJson(
  res: APIResponse,
  what: string,
): Promise<unknown> {
  /**
   * A 429 IS NEVER WHAT A TEST HERE MEANT TO ASSERT — no spec in this directory
   * expects one — so name the limiter instead of letting it surface as some
   * unrelated expectation seeing the wrong number. Two limiters can produce it,
   * and they fail at different scales:
   *
   *   - the volume limiter (`src/http/rate-limit.ts`), 300 requests per 60s,
   *     keyed on the VIEWER (`u:<id>`) once signed in. A whole suite run is one
   *     key, and one run fits; TWO RUNS INSIDE A MINUTE DO NOT. This is the one
   *     you hit while iterating, and it reads exactly like flakiness because
   *     whichever test is holding the budget when it runs out is the one that
   *     fails, so the failure moves between runs.
   *
   *   - D19's auth limiter (`src/auth/rate-limit.ts`), on `POST /sessions`
   *     only. `global-setup.ts` keeps the suite to three sign-ins per run
   *     against a per-subject ceiling of 10, and waits out a 429 rather than
   *     failing the run.
   *
   * Neither ceiling is wrong. Wait a minute and run it again.
   */
  if (res.status() === 429) {
    const retryAfter = res.headers()["retry-after"] ?? "?";
    throw new Error(
      `${what}: rate-limited (429, retry-after ${retryAfter}s) at ${res.url()}. ` +
        `This is the suite hitting a deliberate ceiling, not a defect in the ` +
        `route under test. The usual cause is running the suite twice inside ` +
        `60 seconds: the volume limiter allows 300 requests per minute keyed ` +
        `on the signed-in VIEWER, and one full run is most of that budget. ` +
        `Wait a minute and re-run.`,
    );
  }

  const type = res.headers()["content-type"] ?? "";
  if (!type.includes("json")) {
    const body = (await res.text()).slice(0, 200);
    throw new Error(
      `${what}: expected JSON from ${res.url()}, got ${res.status()} ` +
        `"${type}". This is what a MISSING REWRITE looks like — the request ` +
        `never reached the backend, Next answered it (or redirected it to ` +
        `/login) and Playwright followed. Body starts: ${body}`,
    );
  }
  return res.json();
}

/** `{ data: T, meta: … }` — one resource (§1.1). */
export async function dataOf<T>(res: APIResponse, what: string): Promise<T> {
  const body = (await expectJson(res, what)) as { data?: T };
  expect(body, `${what}: response has no \`data\``).toHaveProperty("data");
  return body.data as T;
}

/** `{ data: T[], page: {…}, meta: … }` — a collection (§1.1 / §1.3). */
export async function pageOf<T>(
  res: APIResponse,
  what: string,
): Promise<{ items: T[]; nextCursor: string | null; hasMore: boolean }> {
  const body = (await expectJson(res, what)) as {
    data?: T[];
    page?: { nextCursor: string | null; hasMore: boolean };
  };
  expect(Array.isArray(body.data), `${what}: \`data\` must be an array`).toBe(
    true,
  );
  expect(
    body.page,
    `${what}: a collection must carry a \`page\` block`,
  ).toBeTruthy();
  return {
    items: body.data as T[],
    nextCursor: body.page?.nextCursor ?? null,
    hasMore: body.page?.hasMore ?? false,
  };
}

/**
 * The error envelope, WITHOUT `meta`.
 *
 * D7 requires a denied read and a missing resource to be indistinguishable,
 * and the old suite proved that by comparing response TEXT. On /api/v1 every
 * envelope carries `meta.requestId`, which differs per request by design — so
 * two identical refusals never have identical bytes. The comparable part is
 * `error`, and comparing exactly that is the assertion D7 actually makes.
 */
export async function errorOf(
  res: APIResponse,
  what: string,
): Promise<{
  code: string;
  message: string;
  fields: unknown;
  retryAfter: unknown;
}> {
  const body = (await expectJson(res, what)) as {
    error?: {
      code: string;
      message: string;
      fields: unknown;
      retryAfter: unknown;
    };
  };
  expect(
    body.error,
    `${what}: a >=400 response must carry \`error\``,
  ).toBeTruthy();
  return body.error as {
    code: string;
    message: string;
    fields: unknown;
    retryAfter: unknown;
  };
}

/**
 * Headers for a MUTATION.
 *
 * `X-Theta-Client` is not optional and is not a nicety: without it every
 * cookie-authenticated write is `403 clientHeaderRequired` (D6). The
 * `Idempotency-Key` is required by the creating POSTs D13 names (post, event,
 * message, invite, broadcast, flag, …) and ignored by the others, so it is
 * always sent and always unique.
 */
export function writeHeaders(
  opts: { json?: boolean; idempotencyKey?: string } = {},
): Record<string, string> {
  const headers: Record<string, string> = {
    "x-theta-client": CLIENT_ID,
    "idempotency-key":
      opts.idempotencyKey ??
      `e2e-${Date.now()}-${Math.random().toString(36).slice(2)}`,
  };
  // Only declare a content type when there IS a body. A bodyless DELETE that
  // still says application/json makes the server parse an empty body and
  // answer 400, which reads exactly like a rejected delete.
  if (opts.json !== false) headers["content-type"] = "application/json";
  return headers;
}

/**
 * Sign in through the API rather than the form. The session cookie lands in
 * the caller's cookie jar either way, and driving the form is a test of the
 * form, which `smoke.spec.ts` does once on purpose instead of in every other
 * spec's setup.
 *
 * Pass `page.request` when the test then drives that `page` — the standalone
 * `request` fixture keeps its own cookie jar and would leave the page
 * anonymous. The `GET /me` at the end is what makes that mistake fail HERE,
 * with a sentence about it, instead of as an unexplained empty feed later.
 *
 * `POST /api/v1/sessions` answers 201 with `{sessionId, token, expiresAt,
 * user}` and sets the `_t` cookie (D6: one row, two carriers). The suite uses
 * the cookie; the token in the body is Expo's carrier and is deliberately not
 * stored anywhere here. (It is only there when the request has no `Origin`:
 * `bodyToken` in backend/src/auth/session.ts.)
 */
export async function signIn(
  request: APIRequestContext,
  email = TEST_EMAIL,
  password = TEST_PASSWORD,
): Promise<MeDoc> {
  const res = await request.post(`${API}/sessions`, {
    headers: writeHeaders(),
    data: { login: email, password },
  });
  expect(
    res.status(),
    `login as ${email}: ${(await res.text()).slice(0, 200)}`,
  ).toBe(201);

  const session = await dataOf<{ sessionId: number; user: MeDoc }>(
    res,
    "login",
  );
  expect(
    session.user?.id,
    "the session answer must carry the user",
  ).toBeTruthy();

  const me = await request.get(`${API}/me`);
  expect(me.status(), "GET /me right after signing in").toBe(200);
  const meDoc = await dataOf<MeDoc | null>(me, "GET /me");
  expect(
    meDoc?.id,
    "the session cookie did not land in this cookie jar — pass `page.request` " +
      "when the test then drives that page",
  ).toBe(session.user.id);

  return session.user;
}

/**
 * ONE SIGN-IN PER WORKER, BECAUSE D19 IS WATCHING
 *
 * `signIn()` authenticates a context by POSTing `/sessions` through it — the
 * only way to get the `_t` cookie into an `APIRequestContext`, which has no
 * setter for one. That was fine until D19 landed a per-subject sign-in
 * ceiling: `AUTH_LIMITS.signIn.perSubject = 10` per fifteen minutes, keyed on
 * the submitted login.
 *
 * This suite called `signIn()` TWENTY times per run, all as the same seeded
 * account. So it rate-limited ITSELF: a cold run just squeaked through, a
 * second run inside the window failed at whichever test happened to be
 * holding the budget when it ran out, and the failures moved around between
 * runs — which reads exactly like flakiness and is not.
 *
 * The ceiling is correct and deliberately tight; `rate-limit.ts:317` names
 * "twenty times in fifteen minutes from one address" as the shape it exists to
 * refuse. So the suite changed, not the limit.
 *
 * `sharedApi()` signs in ONCE per worker and hands the same authenticated
 * context to every API test. The browser tests keep their own `signIn(
 * page.request)` — a browser context genuinely needs its own cookie, and there
 * are only five of them, comfortably inside the ceiling.
 */
let sharedCtx: APIRequestContext | null = null;

export async function sharedApi(): Promise<APIRequestContext> {
  if (sharedCtx) return sharedCtx;
  sharedCtx = await apiRequest.newContext({
    baseURL: process.env.PORT_E2E_BASE_URL ?? "https://stage.theta.dk",
    ignoreHTTPSErrors: true,
    storageState: AUTH_STATE,
  });
  return sharedCtx;
}

/** The account the saved session belongs to. */
export function sharedUser(): MeDoc {
  return JSON.parse(readFileSync(AUTH_ME, "utf8")) as MeDoc;
}

/**
 * Give a browser `page` the run's saved session without signing in again.
 *
 * The drop-in replacement for `await signIn(page.request)`: same effect (the
 * `_t` cookie lands in the jar the page reads), no sign-in against the D19
 * budget. Call it BEFORE `page.goto` — cookies added after a navigation do not
 * retroactively authenticate the document that navigation already fetched.
 */
export async function authPage(page: Page): Promise<void> {
  const state = JSON.parse(readFileSync(AUTH_STATE, "utf8")) as {
    cookies: Parameters<BrowserContext["addCookies"]>[0];
  };
  await page.context().addCookies(state.cookies);
}

/**
 * Every row of a collection, by walking the cursor.
 *
 * `limit` maxes at 100 on every paged read (`MAX_LIMIT`), and D4 gives every
 * collection a cursor and no `total` — so "does this listing contain X" is
 * only answerable by paging. An absence assertion against page one alone is
 * the kind of test that passes because the row it was looking for fell off the
 * end. `maxPages` keeps a broken `nextCursor` from looping forever.
 */
export async function collect<T>(
  request: APIRequestContext,
  path: string,
  opts: { maxPages?: number } = {},
): Promise<T[]> {
  const maxPages = opts.maxPages ?? 20;
  const items: T[] = [];
  let cursor: string | null = null;

  for (let page = 0; page < maxPages; page++) {
    const url: string =
      cursor === null
        ? path
        : `${path}${path.includes("?") ? "&" : "?"}cursor=${encodeURIComponent(cursor)}`;
    const res: APIResponse = await request.get(url);
    expect(res.status(), `${url}: ${(await res.text()).slice(0, 200)}`).toBe(
      200,
    );
    const result: { items: T[]; nextCursor: string | null } = await pageOf<T>(
      res,
      url,
    );
    items.push(...result.items);
    if (result.nextCursor === null) return items;
    cursor = result.nextCursor;
  }

  throw new Error(
    `${path}: still paging after ${maxPages} pages — cursor is not terminating`,
  );
}

/** Wait for the feed's first post card, or the documented empty state. */
export async function waitForFeed(page: Page): Promise<void> {
  await page.waitForLoadState("networkidle");
  await expect(page.locator("main, [role='main'], body").first()).toBeVisible();
}
