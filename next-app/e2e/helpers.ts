import {
  expect,
  request as playwrightRequest,
  type APIRequestContext,
  type Page,
} from "@playwright/test";

import {
  API,
  CLIENT_ID,
  dataOf,
  expectJson,
  pageOf,
  signIn,
  writeHeaders,
  TEST_EMAIL as SEED_EMAIL,
  TEST_PASSWORD as SEED_PASSWORD,
  type MeDoc,
} from "../e2e-port/helpers";

/**
 * The UI suite's fixtures, on `/api/v1`.
 *
 * These used to talk to the Discourse dev stack directly — `Api-Key` /
 * `Api-Username`, `POST /users.json`, `POST /theta/groups`, `POST /posts.json`,
 * a login helper driving a form whose session route was `POST /session`. Step 4
 * deleted `/theta/*` and stopped `next.config.ts` proxying its non-prefixed
 * siblings, so none of it resolves. Four rules fall out of the new contract:
 *
 *   1. There is no admin API key. `/api/v1` authenticates a session, so every
 *      fixture runs as somebody (`seedApi()`). A fixture can only set up what a
 *      real member of the group may set up — which is a feature: a test whose
 *      setup needed powers no user has was testing an unreachable state.
 *   2. There is no `username` anywhere. Rulings O-21/O-22 took the handle off
 *      the wire: `Me` and `UserSummary` carry `id`, `name` and `avatar`, login
 *      takes an email only, a profile is `/profil/{id}`, a mention is `@[id]`.
 *   3. An account is created by invitation, into a group. Registration is
 *      invite-only (quirk A2), invitations are group-scoped, and the token
 *      leaves the server only from `POST /invites/{id}/link` — so
 *      `createUserViaApi` requires a group, as the only path in.
 *   4. No CSRF token. D6 replaced the double-submit cookie with the
 *      `X-Theta-Client` header plus an Origin allowlist, so a mutation sends
 *      what the web app sends and nothing fetches a token first.
 *
 * The transport half (`signIn`, `writeHeaders`, `dataOf`, `pageOf`,
 * `expectJson`) is imported from `e2e-port/helpers`, not copied: two suites
 * with two ways to log in is how the last cutover left one of them broken for a
 * deploy without anybody noticing.
 */

export { API, CLIENT_ID, dataOf, expectJson, pageOf, signIn, writeHeaders };
export type { MeDoc };

/**
 * The seeded fixture-owner account (`backend/tools/seed-portstage-user.ts`).
 *
 * Not an administrator, and `/api/v1` has no admin arm for a test to borrow. It
 * owns what it creates: POSTing a group makes it that group's admin, which is
 * every power the fixtures below need.
 */
export const SEED_LOGIN = process.env.E2E_SEED_EMAIL ?? SEED_EMAIL;
export const SEED_PW = process.env.E2E_SEED_PASSWORD ?? SEED_PASSWORD;

/**
 * The password for accounts this suite registers, not the seed account's.
 * `POST /registrations` enforces `minLength: 10`, so a shorter one is a 422 that
 * reads like a broken invitation.
 */
export const TEST_PASSWORD = process.env.E2E_TEST_PASSWORD ?? "SuperSecret123!";

/**
 * The app origin. The suite drives the Next app, not the backend: `/api/v1/*`
 * is same-origin because `next.config.ts` proxies it, which is also what makes
 * the session cookie first-party for the pages under test.
 *
 * It may have to be https. The backend runs `COOKIE_SECURE=1` on any deployed
 * environment, and a Secure cookie is dropped silently on a plain `http://`
 * origin — every signed-in spec then fails as "not signed in" with no clue why.
 * `http://localhost:3000` is right only against a local dev backend with
 * `COOKIE_SECURE` off; otherwise point `E2E_BASE_URL` at the https origin.
 */
export const BASE_URL = process.env.E2E_BASE_URL ?? "http://localhost:3000";

/** A group id or slug — `{ref}` takes either (§1.2). */
export type GroupRef = number | string;

export interface UserDoc {
  id: number;
  name: string | null;
}

/**
 * What `createUserViaApi` hands back. Declared once because all nine specs used
 * to re-type it inline, each picking the members it needed, so widening the
 * fixture meant editing nine annotations that had no reason to differ.
 */
export interface TestUser {
  user: UserDoc;
  /** The label the server GENERATED from the two halves — what screens render. */
  name: string;
  email: string;
  password: string;
  api: APIRequestContext;
}

export interface GroupDoc {
  id: number;
  slug: string;
  name: string;
  privacyLevel: "public_group" | "private_group" | "secret_group";
  requiresApproval: boolean;
}

export interface PostDoc {
  id: number;
  title: string | null;
  bodyHtml: string;
  excerpt: string;
}

export interface EventDoc {
  id: number;
  title: string;
  startsAt: string;
}

/**
 * Every fixture group's name starts with this, and `globalTeardown` deletes
 * exactly the groups that do.
 *
 * The old teardown matched `/ [a-z0-9]{7,}$/` against every category on the site
 * and hard-deleted the hits — a pattern that can match a real group's name in
 * the migrated corpus, where `DELETE /groups/{ref}` cascades to its posts
 * (quirk G3). A prefix nothing in the corpus has is the difference between a
 * cleanup and a data-loss bug.
 */
export const FIXTURE_PREFIX = "E2E";

/** `Date.now()` in base36 — one per spec file, to keep its fixtures apart. */
export function uniqueSuffix(): string {
  return Date.now().toString(36);
}

/** `E2E RSVPTest m4k1p2` — see `FIXTURE_PREFIX`. */
export function uniqueGroupName(prefix = "Test"): string {
  return `${FIXTURE_PREFIX} ${prefix} ${uniqueSuffix()}`;
}

/** A fresh address per run. Nothing ever sends mail to it. */
export function uniqueEmail(prefix: string): string {
  return `${prefix}_${uniqueSuffix()}@test.local`;
}

// Signed-in API contexts

/**
 * A new cookie jar, signed in as `email`.
 *
 * Playwright's `request.newContext()` does not inherit the config's `baseURL`,
 * so it is passed explicitly — without one every relative path below becomes
 * "Invalid URL", three frames deep in a fixture.
 */
export async function apiAs(
  email: string,
  password: string = TEST_PASSWORD,
): Promise<APIRequestContext> {
  const ctx = await playwrightRequest.newContext({
    baseURL: BASE_URL,
    ignoreHTTPSErrors: true,
  });
  await signIn(ctx, email, password);
  return ctx;
}

let seedContext: APIRequestContext | null = null;

/**
 * The shared fixture-owner context, created once per worker.
 *
 * Cached on purpose: `POST /sessions` is rate-limited per IP. The old suite
 * needed a `globalSetup` raising Discourse's login limits through the admin API
 * to survive its own login storm; that admin API is gone and the limit is not
 * negotiable, so the fix is to stop logging in once per fixture.
 */
export async function seedApi(): Promise<APIRequestContext> {
  if (!seedContext) seedContext = await apiAs(SEED_LOGIN, SEED_PW);
  return seedContext;
}

/**
 * Who a context is signed in as, without signing in again.
 *
 * `GET /me` is viewer-scoped and answers 200 with a null document when there is
 * no viewer (§1.6), never a 401 — so "not signed in" must be checked for rather
 * than caught.
 */
export async function whoAmI(api: APIRequestContext): Promise<MeDoc> {
  const res = await api.get(`${API}/me`);
  expect(res.status(), `GET ${API}/me`).toBe(200);
  const me = await dataOf<MeDoc | null>(res, "GET /me");
  expect(me, "this context is not signed in — `data` was null").toBeTruthy();
  return me as MeDoc;
}

/** `GET /me`'s server-side unread counters (§1.10) — what the bell renders. */
export interface BadgeCounts {
  unreadNotificationCount: number;
  unreadConversationCount: number;
  unreadMessageCount: number;
}

/**
 * The badge counts for whoever `api` is signed in as.
 *
 * The count is the server's, not `notifications.filter(n => !n.read)` over
 * whatever page a client holds — that was the legacy bell, wrong by exactly the
 * rows not yet fetched.
 */
export async function badgeCounts(api: APIRequestContext): Promise<BadgeCounts> {
  const res = await api.get(`${API}/me`);
  expect(res.status(), `GET ${API}/me`).toBe(200);
  const me = await dataOf<{ badges: BadgeCounts } | null>(res, "GET /me");
  expect(me, "this context is not signed in — `data` was null").toBeTruthy();
  return (me as { badges: BadgeCounts }).badges;
}

/** Drop the cached context — `globalTeardown` and worker teardown only. */
export async function disposeSeedApi(): Promise<void> {
  if (!seedContext) return;
  await seedContext.dispose();
  seedContext = null;
}

// Signing in through the UI

/**
 * Log in through the form, as a person would.
 *
 * `loginId` is an email: ruling O-22 removed the username arm from
 * `findLoginCandidate`, so a handle here is a failed login, not a second
 * accepted spelling.
 *
 * Retries once — `POST /api/v1/sessions` is rate-limited and a burst of specs
 * logging in back-to-back can earn a 429.
 */
export async function login(
  page: Page,
  loginId: string,
  password: string = TEST_PASSWORD,
): Promise<void> {
  for (let attempt = 0; attempt < 2; attempt++) {
    await page.goto("/login");
    await page.waitForLoadState("domcontentloaded");

    await page.getByLabel("E-mail", { exact: true }).fill(loginId);
    await page.locator('input[autocomplete="current-password"]').fill(password);
    await page.getByRole("button", { name: /^Log ind$/ }).click();

    try {
      await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 15_000 });
      return;
    } catch {
      if (attempt === 0) {
        await page.waitForTimeout(3_000);
      } else {
        throw new Error(
          `Login failed for "${loginId}" after 2 attempts. The login field takes ` +
            `an EMAIL and only an email (O-22) — a username here is a failed ` +
            `login, not a second spelling. Check the account exists on ` +
            `${BASE_URL} and that the password is right.`,
        );
      }
    }
  }
}

/** Log in through the form as the seeded fixture owner. */
export function loginAsSeedUser(page: Page): Promise<void> {
  return login(page, SEED_LOGIN, SEED_PW);
}

// Fixtures

async function post<T>(
  api: APIRequestContext,
  path: string,
  body: unknown,
  what: string,
  expected: number[] = [200, 201],
): Promise<T> {
  const res = await api.post(`${API}${path}`, { headers: writeHeaders(), data: body });
  expect(
    expected,
    `${what} (POST ${path}): ${res.status()} ${(await res.text()).slice(0, 300)}`,
  ).toContain(res.status());
  return dataOf<T>(res, what);
}

/**
 * Create a group. The caller becomes its admin, which is what lets the rest of
 * these fixtures work without an admin API key.
 *
 * The body is camelCase in the contract's vocabulary — `privacyLevel`,
 * `requiresApproval`, `applicationQuestions`,
 * `allowAnonymousPosts`. Legacy snake_case is not accepted, and
 * `additionalProperties: false` makes a stale key a 422 rather than a silently
 * ignored option.
 */
export async function createGroupViaApi(
  api: APIRequestContext,
  data: {
    name: string;
    privacyLevel?: "public_group" | "private_group" | "secret_group";
    requiresApproval?: boolean;
    applicationQuestions?: string[];
    description?: string;
    allowAnonymousPosts?: boolean;
  },
): Promise<GroupDoc> {
  return post<GroupDoc>(api, "/groups", data, `create group ${data.name}`);
}

/**
 * Register an account and hand back a context already signed in as it.
 *
 * The invitation is the only door (quirk A2). `POST /registrations` refuses
 * every request without a live invite token for that exact address — same 403,
 * same sentence, every case — and a token is minted only by inviting an address
 * into a group and asking for that invitation's link. So `intoGroup` is
 * required, and the account comes out a member of it.
 *
 * The account is created active and signed in: the invitation already proved
 * the address. `requiresActivation` is asserted false so a future change to
 * that rule fails here rather than as a mysteriously signed-out browser.
 *
 * The name is two fields, not one (OSO-430). `users.name` is a stored generated
 * column over `first_name`/`last_name`, and the registration body refuses
 * `name` as the server-owned field it now is — a fixture can neither post a
 * display string nor split one, since the point of the split is that "Anne
 * Kathrine Jensen" has no recoverable halves. The rendered label comes back
 * from the server as `name` rather than being predicted here: asserting on a
 * string the test assembled would re-implement the generated column and pass
 * while the server rendered something else.
 */
export async function createUserViaApi(
  owner: APIRequestContext,
  data: {
    firstName: string;
    lastName: string;
    email: string;
    password?: string;
    intoGroup: GroupRef;
  },
): Promise<TestUser> {
  const password = data.password ?? TEST_PASSWORD;

  const invite = await post<{ id: number }>(
    owner,
    `/groups/${encodeURIComponent(String(data.intoGroup))}/invites`,
    { email: data.email },
    `invite ${data.email} into ${data.intoGroup}`,
  );

  // The one place a token leaves the server on demand (A9). The list endpoint
  // deliberately carries no token and no URL, so this call is not optional.
  const link = await post<{ url: string }>(
    owner,
    `/invites/${invite.id}/link`,
    {},
    `invite link for ${data.email}`,
  );
  const token = inviteTokenFromUrl(link.url);

  const api = await playwrightRequest.newContext({
    baseURL: BASE_URL,
    ignoreHTTPSErrors: true,
  });
  const registration = await post<{
    user: UserDoc;
    requiresActivation: boolean;
  }>(
    api,
    "/registrations",
    {
      email: data.email,
      firstName: data.firstName,
      lastName: data.lastName,
      password,
      inviteToken: token,
    },
    `register ${data.email}`,
    [201],
  );
  expect(
    registration.requiresActivation,
    "an INVITED account is created active — nothing mints a signup token today",
  ).toBe(false);
  expect(
    registration.user.name,
    `the generated label for ${data.firstName} ${data.lastName}`,
  ).toBeTruthy();

  return {
    user: registration.user,
    name: registration.user.name as string,
    email: data.email,
    password,
    api,
  };
}

/**
 * `POST /invites/{id}/link` answers `{url}`, and which url depends on the
 * invitation (`routes/v1/invites.ts`, `modules/auth/links.ts`):
 *
 *   * an address with no account → `/login/opret-konto?invite={token}`
 *   * an invitation naming an existing account → `/invitationer/{token}`
 *
 * Reading the last path segment only — as this used to — returns the literal
 * `opret-konto` for the first shape: a token-shaped string the server cannot
 * find, which `POST /registrations` answers with the same generic 403 it gives
 * a missing token. So the query arm is tried first, and a URL matching neither
 * shape fails here naming the url instead of three calls later.
 */
export function inviteTokenFromUrl(url: string): string {
  const parsed = new URL(url, BASE_URL);
  const queryToken = parsed.searchParams.get("invite");
  if (queryToken) return queryToken;

  const segment = parsed.pathname.split("/").filter(Boolean).pop();
  expect(
    segment && segment !== "opret-konto",
    `no token in invite link "${url}"`,
  ).toBeTruthy();
  return decodeURIComponent(segment as string);
}

/**
 * Join a group as the caller of `api`.
 *
 * Not the shape of the legacy `POST /theta/groups/{id}/invite`, which an admin
 * used to shove an existing account straight into a group. Membership is a
 * singleton at a fixed address (D10(b)), so this is the member's own PUT, and on
 * a group requiring approval it answers 201 with a *pending* row rather than
 * pretending to have joined. A fixture needing an active member must use a
 * public, approval-free group or approve the row afterwards.
 */
export async function joinGroupViaApi(
  api: APIRequestContext,
  ref: GroupRef,
  applicationAnswers?: Record<string, string>,
): Promise<{ status: string; role: string }> {
  const res = await api.put(`${API}/groups/${encodeURIComponent(String(ref))}/membership`, {
    headers: writeHeaders(),
    data: applicationAnswers ? { applicationAnswers } : {},
  });
  expect(
    [200, 201],
    `join group ${ref}: ${res.status()} ${(await res.text()).slice(0, 300)}`,
  ).toContain(res.status());
  return dataOf<{ status: string; role: string }>(res, `join group ${ref}`);
}

/**
 * Approve a pending membership. `userId` is the member's id — people are
 * id-addressed and there is no handle to route by.
 */
export async function approveMemberViaApi(
  owner: APIRequestContext,
  ref: GroupRef,
  userId: number,
): Promise<void> {
  const res = await owner.post(
    `${API}/groups/${encodeURIComponent(String(ref))}/members/${userId}/approve`,
    { headers: writeHeaders() },
  );
  expect(
    [200, 201, 204],
    `approve ${userId} in ${ref}: ${res.status()} ${(await res.text()).slice(0, 300)}`,
  ).toContain(res.status());
}

/**
 * Write a post into a group.
 *
 * `bodyMarkdown`, not `raw`, and no `category`: a post belongs to a group and
 * the group is in the path. No markdown tokens for attachments in either
 * direction (§1.12) — `attachments` are upload ids — and a poll is
 * `polls: [{…}]`, not `[poll]` BBCode in the body.
 */
export async function createPostViaApi(
  api: APIRequestContext,
  ref: GroupRef,
  data: {
    bodyMarkdown: string;
    title?: string | null;
    isAnonymous?: boolean;
    polls?: {
      /** The question. `name` is the contract's spelling, not `question`. */
      name: string;
      options: string[];
      type?: "regular" | "multiple";
      votersVisible?: boolean;
    }[];
  },
): Promise<PostDoc> {
  return post<PostDoc>(
    api,
    `/groups/${encodeURIComponent(String(ref))}/posts`,
    data,
    `create post in ${ref}`,
  );
}

/** Comment on a post. Same vocabulary as a post: `bodyMarkdown`. */
export async function createCommentViaApi(
  api: APIRequestContext,
  postId: number,
  bodyMarkdown: string,
): Promise<{ id: number }> {
  return post<{ id: number }>(
    api,
    `/posts/${postId}/comments`,
    { bodyMarkdown },
    `comment on post ${postId}`,
  );
}

/**
 * Set the caller's reaction on a post.
 *
 * A singleton at a fixed address, so a PUT, and the answer is the complete
 * reaction summary — the legacy `PUT /theta/reactions/{id}` returned counts for
 * whichever post it was handed and left the caller to work out the swap.
 */
export async function setReactionViaApi(
  api: APIRequestContext,
  postId: number,
  emoji: string,
): Promise<void> {
  const res = await api.put(`${API}/posts/${postId}/reaction`, {
    headers: writeHeaders(),
    data: { emoji },
  });
  expect(
    [200, 201],
    `react ${emoji} to post ${postId}: ${res.status()} ${(await res.text()).slice(0, 300)}`,
  ).toContain(res.status());
}

/**
 * Create an event.
 *
 * `groupIds` is required and non-empty: an event hangs off at least one group,
 * and that group's membership is what `can.rsvpGoing` and the page's "Bliv
 * medlem for at tilmelde dig" branch are decided by.
 */
export async function createEventViaApi(
  api: APIRequestContext,
  data: {
    title: string;
    startsAt: string;
    groupIds: number[];
    description?: string | null;
    location?: string | null;
    endsAt?: string | null;
    capacity?: number | null;
    isPrivate?: boolean | null;
  },
): Promise<EventDoc> {
  return post<EventDoc>(api, "/events", data, `create event ${data.title}`);
}

/** Set or withdraw the caller's RSVP. `null` withdraws (DELETE). */
export async function setRsvpViaApi(
  api: APIRequestContext,
  eventId: number,
  status: "going" | "interested" | "not_going" | null,
): Promise<void> {
  const res =
    status === null
      ? await api.delete(`${API}/events/${eventId}/rsvp`, {
          headers: writeHeaders({ json: false }),
        })
      : await api.put(`${API}/events/${eventId}/rsvp`, {
          headers: writeHeaders(),
          data: { status },
        });
  expect(
    [200, 201, 204],
    `rsvp ${status} on event ${eventId}: ${res.status()} ${(await res.text()).slice(0, 300)}`,
  ).toContain(res.status());
}

// UI locators that more than one spec needs

/**
 * The composer is a `contentEditable`, not a `<textarea>`: `RichTextInput`
 * renders `<div role="textbox" data-placeholder="…">` so it can hold mention
 * chips, inline emoji images and formatting. So `getByPlaceholder(…)` and
 * `locator("textarea")` aimed at a composer match nothing —
 * `getByPlaceholder` reads the `placeholder` attribute, which this element does
 * not have. Both the post body and the comment box come through here.
 */
export function composer(page: Page, placeholder: string) {
  return page.locator(`[role="textbox"][data-placeholder="${placeholder}"]`);
}

/**
 * Type into a `contentEditable` composer, firing the input events it listens
 * for. `fill()` cannot be used here: it sets a value on a form control, and
 * this element has none — and the mention/emoji triggers fire on `keyup`, so
 * text that appears without keystrokes never opens the dropdown.
 *
 * `focus: false` continues at the caret: selecting a mention hands focus back
 * to the editor with the caret after the chip, and clicking the box again would
 * move it to wherever the click landed, silently splitting the text under
 * composition.
 */
export async function typeInComposer(
  page: Page,
  placeholder: string,
  text: string,
  opts: { delay?: number; focus?: boolean } = {},
): Promise<void> {
  if (opts.focus !== false) await composer(page, placeholder).click();
  await page.keyboard.type(text, { delay: opts.delay ?? 20 });
}

/** The mention dropdown row for a person, by the display name it shows. */
export function mentionOption(page: Page, displayName: string) {
  return page
    .locator("button")
    .filter({ has: page.locator("p.text-sm.font-medium", { hasText: displayName }) });
}
