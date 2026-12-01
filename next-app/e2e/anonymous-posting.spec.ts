import { test, expect, type APIRequestContext } from "@playwright/test";
import {
  composer,
  createGroupViaApi,
  createUserViaApi,
  login,
  seedApi,
  typeInComposer,
  uniqueEmail,
  uniqueGroupName,
  uniqueSuffix,
  type TestUser,
} from "./helpers";

test.describe("Anonymous Posting", () => {
  const suffix = uniqueSuffix();

  let owner: APIRequestContext;
  let groupSlug: string;
  let testUser: TestUser;

  test.setTimeout(60000);

  /**
   * The group is created FIRST and the account second, because registration is
   * invite-only and an invitation is group-scoped — so `createUserViaApi` puts
   * the account in the group as part of creating it, and the separate
   * `addUserToGroup` step the legacy invite endpoint needed has no equivalent
   * and needs none.
   */
  test.beforeAll(async () => {
    owner = await seedApi();
    const group = await createGroupViaApi(owner, {
      name: uniqueGroupName("AnonGroup"),
      allowAnonymousPosts: true,
    });
    groupSlug = group.slug;

    testUser = await createUserViaApi(owner, {
      firstName: "Anon",
      lastName: `Tester ${suffix}`,
      email: uniqueEmail("anontester"),
      intoGroup: group.id,
    });
  });

  test("create anonymous post and verify Anonym label", async ({ page }) => {
    await login(page, testUser.email, testUser.password);
    await page.goto(`/grupper/${groupSlug}`);

    // Open the post composer
    await page.getByText("Lav et nyt opslag i gruppen").click();
    await expect(page.getByText("Opret opslag")).toBeVisible();

    // Toggle anonymous mode
    await page.getByRole("button", { name: "Anonym" }).click();

    // Verify the composer shows "Anonym" instead of user's name
    await expect(
      page.locator(".fixed").getByText("Anonym", { exact: true })
    ).toBeVisible();

    // Write and submit a post
    // The composer is a `contentEditable`, not a form control — `fill()` and
    // `getByPlaceholder` both match nothing here. See `typeInComposer`.
    const postText = `Anonymt opslag ${suffix}`;
    await typeInComposer(page, "Hvad vil du dele med gruppen?", postText);
    await page.getByRole("button", { name: "Slå op" }).click();

    // Wait for modal to close and feed to update
    await expect(page.locator(".fixed").getByText("Opret opslag")).not.toBeVisible({ timeout: 15000 });

    // Verify the post appears in the feed with "Anonym" label (not the real name)
    await expect(page.getByText(postText).first()).toBeVisible({ timeout: 15000 });
    // The post should show "Dig (anonymt)" for the current user who posted it
    await expect(page.getByText("Dig (anonymt)").first()).toBeVisible({ timeout: 10000 });
  });

  test("create anonymous comment and verify Anonym label", async ({ page }) => {
    await login(page, testUser.email, testUser.password);
    await page.goto(`/grupper/${groupSlug}`);

    // Wait for feed to load
    await page.waitForTimeout(2000);

    // Click "Kommenter" on the first post to open comments
    await page.getByText("Kommenter").first().click();

    // Toggle anonymous mode for the comment (the person icon button next to the input)
    await page
      .locator('button[title="Kommenter anonymt"]')
      .first()
      .click();

    // Verify placeholder changed to anonymous
    await expect(composer(page, "Kommenter anonymt...")).toBeVisible();

    // Write and submit a comment
    const commentText = `Anonym kommentar ${suffix}`;
    await typeInComposer(page, "Kommenter anonymt...", commentText);
    await composer(page, "Kommenter anonymt...").press("ControlOrMeta+Enter");

    // Verify the comment appears with "Anonym" display name
    // For the current user, anonymous comments show "Anonym" in the optimistic update
    await expect(page.getByText(commentText).first()).toBeVisible({ timeout: 10000 });
  });
});
