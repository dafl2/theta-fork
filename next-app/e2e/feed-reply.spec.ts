import { test, expect, type APIRequestContext } from "@playwright/test";
import {
  composer,
  createCommentViaApi,
  createGroupViaApi,
  createPostViaApi,
  createUserViaApi,
  login,
  seedApi,
  typeInComposer,
  uniqueEmail,
  uniqueGroupName,
  uniqueSuffix,
  type TestUser,
} from "./helpers";

/**
 * ============================================================================
 * REPLYING FROM A FEED CARD — THE CASE OSO-563 WAS, WITH THE NETWORK SHUT
 * ============================================================================
 *
 * The bug was not that a reply was slow. It reached the database on the first
 * try and then stayed invisible until a reload, because the write invalidated
 * two query keys nobody was reading and the one that rendered the comments was
 * never told. Everything that could have covered it up — the post page's 1 Hz
 * poll, the feed's own tick, a window focus — was somewhere else or switched
 * off, which is why it looked intermittent.
 *
 * SO THE READS ARE BLOCKED HERE, DELIBERATELY. Once the card is on screen this
 * test aborts every `GET /posts/{id}/comments` and every `GET /feed`, so no
 * refetch of any kind can deliver the reply. What remains is the write-through:
 * the server's own row, spliced into the one thread cache the card renders
 * from. If that ever stops working, this fails in seconds rather than becoming
 * a bug report about "sometimes".
 *
 * The POST shares the thread's path, so the route filter is by METHOD — an
 * abort that caught the write too would test nothing at all.
 *
 * It is a FEED card on purpose. `membership-lifecycle.spec.ts` already replies
 * on the post page, which is the surface that always worked.
 */

test.describe("Replying from a feed card", () => {
  const suffix = uniqueSuffix();
  const postBody = `Opslag der skal besvares i feedet ${suffix}`;
  const ownerComment = `Kommentar fra ejeren ${suffix}`;
  const reply = `Svar skrevet i feedet ${suffix}`;

  let owner: APIRequestContext;
  let testUser: TestUser;

  test.setTimeout(90_000);

  test.beforeAll(async () => {
    owner = await seedApi();
    const group = await createGroupViaApi(owner, {
      name: uniqueGroupName("FeedReply"),
    });

    // The group first, the account second: registration is invite-only and an
    // invitation is group-scoped, so this puts the user in the group as part
    // of creating them.
    testUser = await createUserViaApi(owner, {
      firstName: "Feed",
      lastName: "Svarer",
      email: uniqueEmail("feed-reply"),
      intoGroup: group.slug,
    });

    // Posted and commented by the OWNER, so the reply under test is an answer
    // to somebody else's comment — the shape a reader actually meets.
    const post = await createPostViaApi(owner, group.slug, { bodyMarkdown: postBody });
    await createCommentViaApi(owner, post.id, ownerComment);
  });

  test("the reply appears without any refetch, and the count moves with it", async ({
    page,
  }) => {
    await login(page, testUser.email);
    await page.goto("/feed");

    // The card, painted from the comments the feed entry embeds.
    await expect(page.getByText(postBody)).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText(ownerComment)).toBeVisible({ timeout: 20_000 });
    await expect(page.getByText("1 kommentar", { exact: true })).toBeVisible();

    /**
     * From here the client is on its own. `route.abort()` on the reads leaves
     * the write untouched — same path, different method.
     */
    await page.route(/\/api\/v1\/posts\/\d+\/comments/, (route) =>
      route.request().method() === "GET" ? route.abort() : route.continue(),
    );
    await page.route(/\/api\/v1\/feed(\?|$)/, (route) => route.abort());

    await page.getByText("Svar", { exact: true }).first().click();
    await typeInComposer(page, "Skriv et svar...", reply);
    await composer(page, "Skriv et svar...").press("ControlOrMeta+Enter");

    // The whole point: on screen, under the comment it answers, with every
    // read that could have fetched it refused.
    await expect(page.getByText(reply)).toBeVisible({ timeout: 15_000 });

    /**
     * And the counter moves with it. This is the arithmetic that was wrong
     * once already: the pending rows are added to the WIRE's count, inside the
     * max against the list's length — added to the larger of the two they are
     * counted twice, and two comments read "3 kommentarer".
     */
    await expect(page.getByText("2 kommentarer", { exact: true })).toBeVisible({
      timeout: 15_000,
    });

    // Still there after the composer settles — a row that is spliced in and
    // then dropped by the next render would pass the assertion above.
    await page.waitForTimeout(2_000);
    await expect(page.getByText(reply)).toBeVisible();
  });
});
