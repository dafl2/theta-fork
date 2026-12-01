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

test.describe("Feed Refresh", () => {
  const suffix = uniqueSuffix();

  let owner: APIRequestContext;
  let groupSlug: string;
  let groupId: number;
  let testUser: TestUser;

  test.setTimeout(60000);

  test.beforeAll(async () => {
    owner = await seedApi();
    const group = await createGroupViaApi(owner, { name: uniqueGroupName("FeedGroup") });
    groupSlug = group.slug;
    groupId = group.id;

    testUser = await createUserViaApi(owner, {
      firstName: "Feed",
      lastName: `Tester ${suffix}`,
      email: uniqueEmail("feedtester"),
      intoGroup: group.id,
    });
  });

  test("new post appears in feed without page refresh", async ({ page }) => {
    await login(page, testUser.email, testUser.password);
    await page.goto(`/grupper/${groupSlug}`);

    // Wait for the page to fully load
    await page.waitForLoadState("networkidle");

    // Create a post via API (not through UI) — simulates another member
    // posting. `bodyMarkdown`, not `raw`; the group is in the PATH, not a
    // `category` id in the body; and it is written as the group's owner, who
    // is somebody other than the browser's user.
    const postTitle = `Live opslag ${Date.now().toString(36)}`;
    await createPostViaApi(owner, groupId, {
      title: postTitle,
      bodyMarkdown: `Dette er et live-updating test opslag ${suffix}`,
    });

    // The feed has a 10-second refetch interval, so wait up to 15 seconds
    // for the new post to appear without any manual page refresh
    await expect(page.getByText(postTitle)).toBeVisible({ timeout: 15000 });
  });
});
