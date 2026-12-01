import { test, expect } from "@playwright/test";
import { API, collect, errorOf, sharedApi } from "./helpers";

/**
 * The PR #107 regression class, as an executable test.
 *
 * PR #107 was a group-scoped read that ignored Theta's group privacy and served
 * private- and secret-group content to anonymous callers. The API spec's answer
 * is structural — every route must declare a visibility, and DENIED READS ALWAYS
 * 404 so that "you may not see this" and "this does not exist" are
 * indistinguishable. A 403 here would leak the group's existence.
 *
 * `PRIVATE_GROUP` is a real private group in the migrated corpus with 28 posts
 * that the seeded test account is deliberately NOT a member of.
 *
 * WHAT MOVING TO /api/v1 CHANGED IN THIS FILE, AND WHY IT IS NOT A WEAKENING
 * "Byte-identical" was asserted here by comparing response TEXT. Every
 * /api/v1 envelope carries `meta.requestId` — a different value per request,
 * by design, because it is what a log line is found by — so two responses
 * that ARE the same refusal never have the same bytes. The comparable part is
 * the `error` object, and comparing exactly that is the assertion D7 makes:
 * same status, same `code`, same `message`, same `fields`. `errorOf` strips
 * `meta` and nothing else.
 *
 * The anonymous-feed test changed for a different reason: `/api/v1/feed` is
 * `authenticated` ("my groups" has no anonymous answer to shape), so the old
 * `if (status === 200)` arm can no longer run at all and a test that only
 * executes inside a branch that is now unreachable asserts nothing. It is
 * replaced by both halves stated outright — anonymous gets 401, and a
 * SIGNED-IN NON-MEMBER's feed carries no post from the private group, which
 * is the leak the original was written to catch.
 */
const PRIVATE_GROUP = {
  id: 9242,
  slug: "baaring-banke-groenne-nabofaellesskaber",
};
const NONEXISTENT_GROUP = {
  id: 999_999_999,
  slug: "der-findes-ikke-nogen-gruppe-her",
};

type FeedEntry = { post: { id: number; group: { id: number; slug: string } } };

test.describe("private group content is not readable by anonymous callers", () => {
  test("a private group's posts 404 for anonymous", async ({ request }) => {
    const res = await request.get(`${API}/groups/${PRIVATE_GROUP.id}/posts`);
    expect(
      res.status(),
      `anonymous read of private group ${PRIVATE_GROUP.id} must not succeed`,
    ).not.toBe(200);
    // 404 and ONLY 404: a 403 would confirm the group exists (D7).
    expect(res.status()).toBe(404);
  });

  test("the 404 is indistinguishable from a group that does not exist", async ({
    request,
  }) => {
    const denied = await request.get(`${API}/groups/${PRIVATE_GROUP.id}/posts`);
    const missing = await request.get(
      `${API}/groups/${NONEXISTENT_GROUP.id}/posts`,
    );

    expect(
      denied.status(),
      "a denied read and a missing resource must return the same status, " +
        "or the status alone confirms the group exists",
    ).toBe(missing.status());

    // The bodies must not differ in a way that confirms existence either —
    // `meta.requestId` aside, which differs on every response by design.
    expect(await errorOf(denied, "denied read")).toEqual(
      await errorOf(missing, "missing group"),
    );
  });

  test("the slug form leaks no more than the id form", async ({ request }) => {
    // D8 makes `{ref}` an id OR a slug, so the refusal has two front doors and
    // both have to answer the same way. A slug that resolved before the
    // privacy rule was applied would be an existence oracle with a nicer URL.
    const denied = await request.get(
      `${API}/groups/${PRIVATE_GROUP.slug}/posts`,
    );
    const missing = await request.get(
      `${API}/groups/${NONEXISTENT_GROUP.slug}/posts`,
    );
    expect(denied.status()).toBe(404);
    expect(denied.status()).toBe(missing.status());
    expect(await errorOf(denied, "denied read by slug")).toEqual(
      await errorOf(missing, "missing group by slug"),
    );
  });

  test("a signed-in non-member is treated the same way", async () => {
    const request = await sharedApi();
    const denied = await request.get(`${API}/groups/${PRIVATE_GROUP.id}/posts`);
    const missing = await request.get(
      `${API}/groups/${NONEXISTENT_GROUP.id}/posts`,
    );
    expect(denied.status()).toBe(404);
    expect(denied.status()).toBe(missing.status());
    expect(await errorOf(denied, "denied read")).toEqual(
      await errorOf(missing, "missing group"),
    );
  });

  test("there is no anonymous feed at all", async ({ request }) => {
    const res = await request.get(`${API}/feed`);
    expect(
      res.status(),
      "the home feed is 'my groups' — an anonymous caller has no memberships " +
        "and the honest answer is 401, not an empty feed",
    ).toBe(401);
  });

  test("no private-group content leaks into a non-member's feed", async () => {
    const request = await sharedApi();
    const entries = await collect<FeedEntry>(request, `${API}/feed?limit=100`, {
      maxPages: 5,
    });
    const groups = entries.map((e) => e.post.group);
    expect(
      groups.map((g) => g.id),
      "the seeded account is not a member of the private group",
    ).not.toContain(PRIVATE_GROUP.id);
    expect(
      groups.map((g) => g.slug),
      "a private group's slug must not appear in a non-member's feed",
    ).not.toContain(PRIVATE_GROUP.slug);
  });
});
