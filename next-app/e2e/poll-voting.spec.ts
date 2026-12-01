import { test, expect, type APIRequestContext } from "@playwright/test";
import {
  createGroupViaApi,
  createPostViaApi,
  createUserViaApi,
  login,
  seedApi,
  uniqueEmail,
  uniqueGroupName,
  uniqueSuffix,
  type TestUser,
} from "./helpers";

test.describe("Poll Voting", () => {
  const suffix = uniqueSuffix();

  let owner: APIRequestContext;
  let groupSlug: string;
  let testUser: TestUser;

  test.setTimeout(60000);

  test.beforeAll(async () => {
    owner = await seedApi();
    const group = await createGroupViaApi(owner, { name: uniqueGroupName("PollGroup") });
    groupSlug = group.slug;

    testUser = await createUserViaApi(owner, {
      firstName: "Poll",
      lastName: `Tester ${suffix}`,
      email: uniqueEmail("polltester"),
      intoGroup: group.id,
    });

    /**
     * A POLL IS STRUCTURED INPUT NOW, NOT BBCODE IN THE BODY.
     *
     * `[poll type=regular results=always chartType=bar] * Pizza …[/poll]` was
     * markup the Discourse poll plugin parsed out of `raw`. §1.12 took every
     * markdown token out of the wire in both directions: a poll is
     * `polls: [{name, options, type, votersVisible}]` on
     * `POST /groups/{ref}/posts`, and it comes back as a `Poll` on the card
     * rather than as HTML the client has to scrape. Voting is
     * `PUT /posts/{id}/polls/{pollId}/vote`, and withdrawing is its DELETE.
     */
    await createPostViaApi(owner, group.id, {
      title: `Afstemning ${suffix}`,
      bodyMarkdown: "Hvad foretrækker du?",
      polls: [
        {
          name: "Hvad foretrækker du?",
          options: ["Pizza", "Pasta", "Sushi"],
          type: "regular",
        },
      ],
    });
  });

  test("vote on poll, remove vote, re-vote", async ({ page }) => {
    await login(page, testUser.email, testUser.password);
    await page.goto(`/grupper/${groupSlug}`);

    // Wait for the poll to appear in the feed
    await expect(page.getByText("Pizza").first()).toBeVisible({ timeout: 15000 });

    // Click an option to vote
    await page.getByText("Pizza").first().click();

    // Verify results bars appear with percentages
    await expect(page.getByText("%").first()).toBeVisible({ timeout: 10000 });

    // Verify "Fjern stemme" button appears
    await expect(page.getByText("Fjern stemme")).toBeVisible({ timeout: 10000 });

    // Click "Fjern stemme" to remove vote
    await page.getByText("Fjern stemme").click();

    // Wait for the voting UI to reappear (buttons instead of result bars)
    // After removing, the poll options should be clickable again
    await expect(page.getByText("Fjern stemme")).not.toBeVisible({ timeout: 10000 });

    // Vote for a different option
    await page.getByText("Sushi").first().click();

    // Verify new selection shows with results
    await expect(page.getByText("%").first()).toBeVisible({ timeout: 10000 });
    await expect(page.getByText("Fjern stemme")).toBeVisible({ timeout: 10000 });
  });
});
