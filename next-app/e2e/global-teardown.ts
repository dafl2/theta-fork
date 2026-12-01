import { API, BASE_URL, FIXTURE_PREFIX, disposeSeedApi, pageOf, seedApi, writeHeaders } from "./helpers";

/**
 * CLEANUP, WITHOUT AN ADMIN API
 *
 * WHAT THIS USED TO DO, AND WHY NONE OF IT SURVIVES. It drove the Discourse
 * admin API on `http://localhost:4200` — `GET /admin/users/list/active.json`,
 * `DELETE /admin/users/{id}.json` with `delete_posts: true`, and
 * `DELETE /categories/{id}` — matching test users by USERNAME PREFIX and test
 * categories by the regex `/ [a-z0-9]{7,}$/` over every category on the site.
 * Every one of those routes is gone with the legacy backend, and `/api/v1` has
 * no admin surface at all: there is NO route that deletes an account, by
 * design.
 *
 * SO ACCOUNTS ARE NOT CLEANED UP, and saying so plainly is better than a
 * teardown that looks thorough and is not. The suite's accounts are
 * `*_<base36>@test.local`, invite-only, and nothing mails them; on a mock stage
 * they accumulate harmlessly. If that ever stops being acceptable the fix is a
 * backend route, not a workaround here.
 *
 * GROUPS ARE, and only the ones this suite created. `DELETE /groups/{ref}` is a
 * HARD delete whose foreign keys cascade to the group's posts, memberships,
 * documents and emoji (quirk G3) — so the old name regex, which could match a
 * real migrated group, was a data-loss bug waiting for a name ending in
 * something base36-shaped. Matching `FIXTURE_PREFIX` instead means the pattern
 * cannot hit anything the suite did not make. The listing is scoped to
 * `?member=me` for the same reason.
 */
export default async function globalTeardown() {
  let api;
  try {
    api = await seedApi();
  } catch {
    // Nothing to clean up if the fixture owner cannot sign in — and failing the
    // whole run in teardown would bury the real failure that came before it.
    return;
  }

  try {
    let cursor: string | null = null;
    const doomed: { ref: string; name: string }[] = [];

    for (let page = 0; page < 20; page++) {
      const query: string = cursor
        ? `?member=me&limit=100&cursor=${encodeURIComponent(cursor)}`
        : "?member=me&limit=100";
      const res = await api.get(`${API}/groups${query}`);
      if (res.status() !== 200) break;

      const listing: { items: { id: number; name: string }[]; nextCursor: string | null } =
        await pageOf<{ id: number; name: string }>(res, "my groups");
      for (const group of listing.items) {
        if (group.name.startsWith(`${FIXTURE_PREFIX} `)) {
          doomed.push({ ref: String(group.id), name: group.name });
        }
      }
      if (listing.nextCursor === null) break;
      cursor = listing.nextCursor;
    }

    for (const group of doomed) {
      // A group with SUB-GROUPS is 422 until those are dealt with, and a group
      // somebody else owns is 403/404. Neither is worth failing a run over.
      await api
        .delete(`${API}/groups/${group.ref}`, { headers: writeHeaders({ json: false }) })
        .catch(() => undefined);
    }
  } catch (err) {
    console.warn(`e2e teardown: group cleanup on ${BASE_URL} did not finish — ${String(err)}`);
  } finally {
    await disposeSeedApi();
  }
}
