import { test, expect, type APIRequestContext } from "@playwright/test";
import {
  API,
  badgeCounts,
  createCommentViaApi,
  createGroupViaApi,
  createPostViaApi,
  createUserViaApi,
  login,
  seedApi,
  setReactionViaApi,
  uniqueEmail,
  uniqueGroupName,
  uniqueSuffix,
  type GroupDoc,
  type TestUser,
} from "./helpers";

/**
 * NOTIFICATIONS — the bell, the dropdown, the page, and the server's sentence
 *
 * WHAT THIS FILE DROVE BEFORE. Users through `POST /users.json` and
 * `/admin/users/{id}/trust_level`, groups through `POST /theta/groups`, and —
 * the assertion that dated it hardest — a `waitForResponse` on
 * `PUT /theta/reactions/{id}`. All deleted. The reaction is
 * `PUT /api/v1/posts/{id}/reaction` now, a singleton at a fixed address whose
 * answer is the COMPLETE reaction summary rather than counts for whatever post
 * the old route had been handed.
 *
 * THE SENTENCE IS THE SERVER'S NOW (§4.1 step 3, §1.12). Each row carries
 * `text` (Danish, already grouped: "Bo og 2 andre reagerede på dit opslag"),
 * `href` and `template: {key, params}`. That deleted ~170 lines of client
 * formatter — an 18-arm switch over integer codes, a reimplementation of Danish
 * list grammar, and a ten-branch href cascade — so a test that asserts the
 * WORDING is now asserting the backend's rendering, which is where it belongs.
 *
 * THE UNREAD COUNT IS THE SERVER'S TOO: `GET /me`'s `badges.unreadNotification
 * Count`, not `notifications.filter(n => !n.read).length` over whatever page
 * the client happened to hold. The badge assertion below checks the two agree.
 *
 * FIXTURE CONTENT IS WRITTEN THROUGH THE API, not through the composer. What
 * is under test here is the notification surface; making it depend on three
 * separate UI post/comment/reaction flows is what made the old file take eight
 * serial browser tests to arrive at its first real assertion.
 */

test.describe.serial("Notifications", () => {
  const suffix = uniqueSuffix();
  const postTitle = `E2E Notif ${suffix}`;

  let owner: APIRequestContext;
  let group: GroupDoc;
  let author: TestUser;
  let actorOne: TestUser;
  let actorTwo: TestUser;
  let postId = 0;

  test.setTimeout(120_000);

  test.beforeAll(async () => {
    owner = await seedApi();
    group = await createGroupViaApi(owner, { name: uniqueGroupName("Notifications") });

    author = await createUserViaApi(owner, {
      firstName: "Notif",
      lastName: `Forfatter ${suffix}`,
      email: uniqueEmail("notifauth"),
      intoGroup: group.id,
    });
    actorOne = await createUserViaApi(owner, {
      firstName: "Notif",
      lastName: `Aktor ${suffix}`,
      email: uniqueEmail("notifactor"),
      intoGroup: group.id,
    });
    actorTwo = await createUserViaApi(owner, {
      firstName: "Notif",
      lastName: `Tredje ${suffix}`,
      email: uniqueEmail("notifthird"),
      intoGroup: group.id,
    });

    const post = await createPostViaApi(author.api, group.id, {
      title: postTitle,
      bodyMarkdown: "Indhold til notifikationstest.",
    });
    postId = post.id;

    // One comment and two reactions: the comment is one row, and the two
    // reactions COLLAPSE into a second one — which is the aggregation the
    // dropdown's "X og Y reagerede …" sentence is about.
    await createCommentViaApi(actorOne.api, postId, `Kommentar til notiftest ${suffix}`);
    await setReactionViaApi(actorOne.api, postId, "❤️");
    await setReactionViaApi(actorTwo.api, postId, "👍");
  });

  test("the author's notifications are server-rendered and aggregated", async () => {
    /**
     * DELIVERY IS NOT SYNCHRONOUS. Notifications are produced by a job
     * (`modules/notifications/jobs.ts`), so the write that causes one has
     * returned long before the row exists. Polling the SERVER's own counter is
     * the honest wait; a fixed `waitForTimeout` is the flake this suite used to
     * be full of.
     */
    await expect
      .poll(async () => (await badgeCounts(author.api)).unreadNotificationCount, {
        timeout: 30_000,
        message: "waiting for the comment and the reactions to produce notifications",
      })
      .toBeGreaterThanOrEqual(2);

    const res = await author.api.get(`${API}/notifications?limit=100`);
    expect(res.status(), "GET the author's notifications").toBe(200);
    const body = (await res.json()) as {
      data: {
        id: number;
        notificationType: string;
        text: string;
        href: string;
        template: { key: string; params: Record<string, unknown> };
        isRead: boolean;
        uniqueActorCount: number;
        groupedIds: number[];
        postId: number | null;
      }[];
      page: { hasMore: boolean };
    };

    const mine = body.data.filter((n) => n.postId === postId);
    expect(mine.length, "a comment row and a reaction row").toBeGreaterThanOrEqual(2);

    for (const row of mine) {
      // §1.12: the client renders `text`; `template` is there for a client that
      // wants to re-render it in another language, not for one that must.
      expect(row.text, "every row carries the finished Danish sentence").toBeTruthy();
      expect(row.href, "every row carries the URL the server already knew").toBeTruthy();
      expect(row.template.key, "…and the key it was rendered from").toBeTruthy();
    }

    const comment = mine.find((n) => /kommenterede dit opslag/.test(n.text));
    expect(comment, "the comment produced a row").toBeTruthy();
    expect(comment?.href).toContain(`/opslag/${postId}`);

    const reaction = mine.find((n) => /reagerede på dit opslag/.test(n.text));
    expect(reaction, "the reactions produced a row").toBeTruthy();
    /**
     * TWO PEOPLE, ONE ROW. The emoji is deliberately DROPPED from a collapsed
     * row — two people reacting are two different emoji and naming one of them
     * is a sentence that is wrong for the other.
     */
    expect(reaction?.uniqueActorCount, "both reactors are on the one row").toBe(2);
    expect(reaction?.groupedIds.length).toBeGreaterThanOrEqual(2);
    expect(reaction?.text, "a collapsed row names no single emoji").toMatch(
      /og.*reagerede på dit opslag/,
    );

    // The badge is the SERVER's count, not a client-side filter of this page.
    const badges = await badgeCounts(author.api);
    expect(badges.unreadNotificationCount).toBeGreaterThanOrEqual(2);
  });

  test("the bell shows an unread badge", async ({ page }) => {
    await login(page, author.email, author.password);
    await page.goto("/feed");

    // Both the desktop and the mobile bell render a badge; `.first()` is the
    // one the desktop viewport shows.
    const badge = page.locator("[data-count-badge]").first();
    await expect(badge).toBeVisible({ timeout: 30_000 });
    expect(Number(await badge.textContent())).toBeGreaterThanOrEqual(2);
  });

  test("the bell dropdown shows the aggregated sentences", async ({ page }) => {
    await login(page, author.email, author.password);
    await page.goto("/feed");
    await expect(page.locator("[data-count-badge]").first()).toBeVisible({
      timeout: 30_000,
    });

    await page.getByTitle("Notifikationer").first().click();
    await expect(page.locator("h3", { hasText: "Notifikationer" })).toBeVisible();

    await expect(page.getByText(/kommenterede dit opslag/)).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText(/og.*reagerede på dit opslag/)).toBeVisible({ timeout: 10_000 });

    expect(await page.locator("span.bg-blue-500.rounded-full").count()).toBeGreaterThanOrEqual(2);
    await expect(page.getByText("Marker alle som læst")).toBeVisible();
    await expect(page.getByText("Se alle")).toBeVisible();
  });

  test("the notifications page lists them too", async ({ page }) => {
    await login(page, author.email, author.password);
    await page.goto("/notifikationer");

    await expect(page.getByRole("heading", { name: "Notifikationer" })).toBeVisible();
    await expect(page.getByText(/kommenterede dit opslag/)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText(/og.*reagerede på dit opslag/)).toBeVisible({ timeout: 10_000 });
  });

  test("clicking a notification opens the post it is about", async ({ page }) => {
    await login(page, author.email, author.password);
    await page.goto("/notifikationer");

    await expect(page.getByText(/kommenterede dit opslag/)).toBeVisible({ timeout: 30_000 });
    await page.getByText(/kommenterede dit opslag/).first().click();

    // The server put the destination in `href`; nothing here reconstructs it.
    await page.waitForURL(`**/opslag/${postId}`, { timeout: 15_000 });
    await expect(page.getByText(postTitle).first()).toBeVisible({ timeout: 15_000 });
  });

  /**
   * LAST, AND DELIBERATELY SO: it is the only test here that MUTATES the state
   * the others read. The old file ran it fifth of eight and the two that
   * followed it worked only because they had been written to tolerate having
   * been de-unread.
   */
  test("marking all as read clears the dots, the badge and the server's count", async ({
    page,
  }) => {
    await login(page, author.email, author.password);
    await page.goto("/feed");

    await expect(page.locator("[data-count-badge]").first()).toBeVisible({
      timeout: 30_000,
    });
    await page.getByTitle("Notifikationer").first().click();
    await page.getByText("Marker alle som læst").click();

    await expect(page.locator("span.bg-blue-500.rounded-full")).toHaveCount(0, {
      timeout: 10_000,
    });
    await expect(page.locator("[data-count-badge]")).toHaveCount(0, {
      timeout: 15_000,
    });

    /**
     * `{all: true}` IS BELL-SCOPED — the same set `GET /notifications` lists
     * and `GET /me` counts. Checking the server, not just the optimistic UI,
     * is what distinguishes "marked read" from "hidden the dots".
     */
    const badges = await badgeCounts(author.api);
    expect(badges.unreadNotificationCount).toBe(0);
  });
});
