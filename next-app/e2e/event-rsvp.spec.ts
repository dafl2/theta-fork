import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import {
  API,
  createEventViaApi,
  createGroupViaApi,
  loginAsSeedUser,
  pageOf,
  seedApi,
  setRsvpViaApi,
  uniqueGroupName,
  whoAmI,
} from "./helpers";

/**
 * EVENT RSVP — the screen, against `/api/v1/events`
 *
 * THE SETUP USED TO BE `POST http://localhost:4200/theta/events` with an
 * `Api-Key` header and a `{ starts_at, group_ids }` body, answering
 * `{ event: { id } }`. All three of those are gone: the route, the API-key
 * auth, and the envelope. It is `POST /api/v1/events` now — a SESSION, a
 * camelCase `{ startsAt, groupIds }`, and `{ data: … }` with the event at the
 * top level of `data`.
 *
 * THE RSVP ITSELF MOVED TOO, and the screen's behaviour moved with it:
 *
 *   - `PUT /events/{id}/rsvp` requires an ACTIVE MEMBERSHIP of a hosting group
 *     (`403 membershipRequired`). The fixture owner creates the group, which
 *     makes it that group's admin, so the button is offered rather than the
 *     "Bliv medlem for at tilmelde dig" link — and that is now a real branch
 *     this fixture has to satisfy on purpose.
 *   - WITHDRAWING IS A `DELETE`, not a `"remove"` pseudo-status. Pressing the
 *     answer you already hold is what sends it.
 *   - The response is the complete `{rsvpSummary, myRsvp}` and the page renders
 *     from it, so there is no optimistic mirror to race.
 */

const startsAt = () => new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString();

/**
 * The widget is `div.relative > button` with the menu in a sibling
 * `div.absolute.w-48` that exists ONLY while it is open (`EventRsvpButton`).
 * The trigger precedes the menu in DOM order, so `.first()` is the trigger and
 * never one of the identically-named options inside the menu.
 */
function trigger(page: Page) {
  return page.getByRole("button", { name: /^(Tilmeld|Deltager|Interesseret|Kan ikke)/ }).first();
}
function menu(page: Page) {
  return page.locator("div.absolute.w-48");
}

test.describe("Event RSVP", () => {
  let owner: APIRequestContext;
  let groupId: number;
  let eventId: number;
  let viewerId: number;

  test.setTimeout(60_000);

  test.beforeAll(async () => {
    owner = await seedApi();

    const group = await createGroupViaApi(owner, { name: uniqueGroupName("RSVP") });
    groupId = group.id;

    const event = await createEventViaApi(owner, {
      title: `E2E RSVP ${Date.now().toString(36)}`,
      startsAt: startsAt(),
      groupIds: [groupId],
      description: "En begivenhed til RSVP-test",
      location: "Testlokation",
    });
    eventId = event.id;

    // Who the browser will be. `/profil/{id}` is the only profile address
    // there is (O-21a), so the attendee-link assertion below needs the id.
    const me = await whoAmI(owner);
    viewerId = me.id;
  });

  /**
   * EVERY TEST STARTS WITH NO RSVP. The old file ran eight tests against one
   * accumulating state and opened three of them with "if already going, remove
   * it first" — which is a test reading the state it is supposed to assert.
   * `DELETE` answers 200 even when there was nothing to remove, so this is
   * unconditional.
   */
  test.beforeEach(async () => {
    await setRsvpViaApi(owner, eventId, null);
  });

  test("offers 'Tilmeld' to a member who has not answered", async ({ page }) => {
    await loginAsSeedUser(page);
    await page.goto(`/begivenheder/${eventId}`);

    await expect(trigger(page)).toContainText("Tilmeld");
  });

  test("opens the dropdown and offers all three answers", async ({ page }) => {
    await loginAsSeedUser(page);
    await page.goto(`/begivenheder/${eventId}`);

    await trigger(page).click();

    await expect(menu(page).getByRole("button", { name: /^Deltager/ })).toBeVisible();
    await expect(menu(page).getByRole("button", { name: /^Interesseret/ })).toBeVisible();
    await expect(menu(page).getByRole("button", { name: /^Kan ikke/ })).toBeVisible();
  });

  test("answering 'Deltager' updates the button, the count and the server", async ({ page }) => {
    await loginAsSeedUser(page);
    await page.goto(`/begivenheder/${eventId}`);

    await trigger(page).click();
    await menu(page).getByRole("button", { name: /^Deltager/ }).click();

    await expect(trigger(page)).toContainText("Deltager");
    // `attendeeCountLabel(1)` — singular. Two would be "2 deltagere".
    await expect(page.getByText("1 deltager").first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Deltagere (1)" })).toBeVisible();

    // The screen agrees with the collection behind it. `/rsvps` is the renamed
    // `/attendees`, cursor-paged, with no `meta.total` to shortcut this.
    const res = await owner.get(`${API}/events/${eventId}/rsvps?status=going`);
    expect(res.status(), "GET the event's RSVPs").toBe(200);
    const { items } = await pageOf<{ user: { id: number }; status: string }>(res, "rsvps");
    expect(items.map((r) => r.user.id)).toContain(viewerId);
  });

  test("answering 'Interesseret' changes the button", async ({ page }) => {
    await loginAsSeedUser(page);
    await page.goto(`/begivenheder/${eventId}`);

    await trigger(page).click();
    await menu(page).getByRole("button", { name: /^Interesseret/ }).click();

    await expect(trigger(page)).toContainText("Interesseret");
    await expect(page.getByRole("button", { name: "Interesserede (1)" })).toBeVisible();
  });

  test("pressing the answer you hold withdraws it", async ({ page }) => {
    await loginAsSeedUser(page);
    await page.goto(`/begivenheder/${eventId}`);

    await trigger(page).click();
    await menu(page).getByRole("button", { name: /^Deltager/ }).click();
    await expect(trigger(page)).toContainText("Deltager");

    // The held answer is the one marked "(fjern)"; pressing it is the DELETE.
    await trigger(page).click();
    await menu(page).getByRole("button", { name: /\(fjern\)/ }).click();

    await expect(trigger(page)).toContainText("Tilmeld");
    await expect(page.getByRole("button", { name: "Deltagere (0)" })).toBeVisible();
  });

  test("the attendee list links to the ID-addressed profile", async ({ page }) => {
    await loginAsSeedUser(page);
    await page.goto(`/begivenheder/${eventId}`);

    await trigger(page).click();
    await menu(page).getByRole("button", { name: /^Deltager/ }).click();
    await expect(trigger(page)).toContainText("Deltager");

    const attendees = page.locator("h2", { hasText: "Deltagere" });
    await attendees.scrollIntoViewIfNeeded();

    /**
     * `/profil/{id}` AND NOTHING ELSE. `username` is off the wire (O-21/O-22),
     * a handle-addressed profile 404s, and the corpus contains accounts whose
     * numeric handle equals a DIFFERENT account's id — so a link built from
     * anything but the id can silently open a stranger's profile. The exact
     * href is the assertion.
     */
    await expect(page.locator(`a[href="/profil/${viewerId}"]`).first()).toBeVisible();
  });

  test("the dropdown closes when clicking outside", async ({ page }) => {
    await loginAsSeedUser(page);
    await page.goto(`/begivenheder/${eventId}`);

    await trigger(page).click();
    await expect(menu(page)).toBeVisible();

    await page.locator("h1").first().click();

    await expect(menu(page)).toHaveCount(0);
  });

  test("the back link navigates to the events list", async ({ page }) => {
    await loginAsSeedUser(page);
    await page.goto(`/begivenheder/${eventId}`);

    await page.getByRole("link", { name: "Begivenheder" }).first().click();
    await page.waitForURL("**/begivenheder");
  });
});
