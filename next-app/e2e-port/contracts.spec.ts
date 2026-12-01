import { test, expect } from "@playwright/test";
import { API, collect, expectJson, pageOf, sharedApi } from "./helpers";

/**
 * Shape guards for the endpoints the app depends on but that the seeded account
 * has no data for. They assert the CONTRACT (status + envelope shape), not
 * content, so they stay meaningful on an empty corpus — and they are the
 * tripwire for the /api/v1 surface: a route that stopped answering or changed
 * shape without the frontend being updated fails here.
 *
 * THIS FILE USED TO PIN `/theta/*`'s WIRE FORMAT. Its four endpoints moved:
 *
 *     /theta/events         ->  /api/v1/events
 *     /theta/conversations  ->  /api/v1/conversations
 *     /theta/notifications  ->  /api/v1/notifications
 *     /theta/groups         ->  /api/v1/groups
 *
 * and with them the ENVELOPE. A legacy listing was `{ <plural>: [...] }` with
 * an optional `meta` block; every /api/v1 collection is `{ data: [...],
 * page: {nextCursor, prevCursor, hasMore, limit}, meta: {requestId, …} }`,
 * with no `total` anywhere (D4) — so `hasMeta` is not a per-endpoint fact any
 * more and the assertions below apply to all four.
 *
 * TWO OF THE FOUR CHANGED THEIR ANSWER TO AN ANONYMOUS CALLER, and both are
 * deliberate widenings recorded in the routes themselves:
 *
 *   `/api/v1/groups` is PUBLIC. Every legacy listing began with
 *   `requireUser()`, so explore could not be server-rendered for a visitor
 *   while each individual group's shell has always been anonymously readable;
 *   §1.6 makes anonymous a viewer and the EXISTENCE rule keeps secret groups
 *   out of the answer for everybody.
 *
 *   A refused read is 401 `unauthenticated`, not the legacy 403
 *   `not_signed_in` (D7, and `problems.ts` calls the divergence out by name).
 *
 * `/api/v1/feed` takes the vacated place in the "must refuse anonymous" set:
 * the home feed is "my groups", so there is no anonymous answer to shape.
 */
const CONTRACTS = [
  // `anonymous: "allow"` — event and group discovery are public by design.
  { path: `${API}/events`, anonymous: "allow" },
  { path: `${API}/groups`, anonymous: "allow" },
  // Per-viewer surfaces: 401 for a caller with no session.
  { path: `${API}/conversations`, anonymous: "refuse" },
  { path: `${API}/notifications`, anonymous: "refuse" },
  { path: `${API}/feed`, anonymous: "refuse" },
] as const;

for (const c of CONTRACTS) {
  test(`${c.path} answers with a { data: [], page: {…} } envelope`, async () => {
    const request = await sharedApi();
    const res = await request.get(c.path);
    expect(res.status(), `${c.path}: ${(await res.text()).slice(0, 200)}`).toBe(
      200,
    );

    const { items, hasMore } = await pageOf<unknown>(res, c.path);
    expect(
      Array.isArray(items),
      `${c.path} must return \`data\` as an array`,
    ).toBe(true);
    expect(
      typeof hasMore,
      `${c.path}'s page block must carry \`hasMore\``,
    ).toBe("boolean");
  });
}

test("every response carries meta.requestId", async () => {
  const request = await sharedApi();
  const res = await request.get(`${API}/notifications`);
  const body = (await expectJson(res, "meta")) as {
    meta?: { requestId?: string };
  };
  expect(
    body.meta?.requestId,
    "§1.1: every envelope carries meta.requestId, and it is what a log line is found by",
  ).toBeTruthy();
});

test("per-viewer endpoints refuse an anonymous caller", async ({ request }) => {
  for (const c of CONTRACTS.filter((x) => x.anonymous === "refuse")) {
    const res = await request.get(c.path);
    expect(res.status(), `${c.path} must not serve an anonymous caller`).toBe(
      401,
    );
  }
});

test("publicly discoverable endpoints serve an anonymous caller", async ({
  request,
}) => {
  for (const c of CONTRACTS.filter((x) => x.anonymous === "allow")) {
    const res = await request.get(c.path);
    expect(res.status(), `${c.path} is public by design`).toBe(200);
    await pageOf<unknown>(res, c.path);
  }
});

/**
 * The PR #107 shape, applied to events.
 *
 * `/api/v1/events` answers 200 to an anonymous caller by design — public
 * events should be discoverable without an account — so its privacy depends
 * entirely on its own filtering rather than on a session check. Ruling 7
 * (§6.1) decided an event inherits its group's privacy, so a private group's
 * event must not appear.
 *
 * Two fixtures are seeded in the corpus for this: event 6 in public group 44,
 * and event 7 in private group 9242. Asserting on the KNOWN PRIVATE EVENT'S
 * ABSENCE is deliberate — an earlier version of this test checked each
 * returned event's `group.privacy_level`, which the serializer does not emit,
 * so it defaulted to "public_group" and would have passed even while leaking.
 *
 * `?from=` IS LOAD-BEARING. With neither `from` nor `to` the listing means
 * "upcoming" (`starts_at > now()`), so a fixture seeded once and left alone
 * silently drops out of it as time passes and the presence assertion below
 * would start passing for the wrong reason — and then the absence assertion
 * would too. An explicit lower bound asks for the whole corpus, and `collect`
 * walks the cursor so a row cannot hide on page two either.
 */
const ALL_TIME = "1970-01-01T00:00:00Z";
const PUBLIC_EVENT = { id: 6, title: "E2E offentligt arrangement" };
const PRIVATE_GROUP_EVENT = { id: 7, title: "E2E privat arrangement" };

type EventRow = { id: number; title: string };

test("the anonymous event listing exposes no private-group event", async ({
  request,
}) => {
  const events = await collect<EventRow>(
    request,
    `${API}/events?from=${ALL_TIME}&limit=100`,
  );

  const ids = events.map((e) => e.id);
  const titles = JSON.stringify(events);

  expect(
    ids,
    "the public-group event must be discoverable anonymously",
  ).toContain(PUBLIC_EVENT.id);

  expect(
    ids,
    `event ${PRIVATE_GROUP_EVENT.id} belongs to a PRIVATE group and must not be listed anonymously`,
  ).not.toContain(PRIVATE_GROUP_EVENT.id);
  expect(
    titles.includes(PRIVATE_GROUP_EVENT.title),
    "the private group's event title must not appear anywhere in the anonymous response",
  ).toBe(false);
});

test("a signed-in non-member also cannot see the private group's event", async () => {
  const request = await sharedApi();
  const events = await collect<EventRow>(
    request,
    `${API}/events?from=${ALL_TIME}&limit=100`,
  );
  expect(
    events.map((e) => e.id),
    "the seeded account is not a member of group 9242",
  ).not.toContain(PRIVATE_GROUP_EVENT.id);
});

/**
 * The same rule at the event's own address. A listing that filters correctly
 * and a detail route that does not is the PR #107 shape exactly — one surface
 * consulting the privacy rule and its neighbour serving the same row without
 * it — and D7 says the refusal is a 404, indistinguishable from a missing id.
 */
test("the private group's event 404s at its own address", async ({
  request,
}) => {
  const anon = await request.get(`${API}/events/${PRIVATE_GROUP_EVENT.id}`);
  expect(anon.status(), "anonymous must not read a private group's event").toBe(
    404,
  );

  const api = await sharedApi();
  const nonMember = await api.get(`${API}/events/${PRIVATE_GROUP_EVENT.id}`);
  expect(
    nonMember.status(),
    "a signed-in non-member is treated the same way",
  ).toBe(404);

  const publicEvent = await api.get(`${API}/events/${PUBLIC_EVENT.id}`);
  expect(publicEvent.status(), "the public-group event is readable").toBe(200);
});
