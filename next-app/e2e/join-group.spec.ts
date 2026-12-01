import { test, expect, type APIRequestContext } from "@playwright/test";
import {
  createGroupViaApi,
  createUserViaApi,
  login,
  loginAsSeedUser,
  seedApi,
  uniqueEmail,
  uniqueGroupName,
  uniqueSuffix,
  type TestUser,
} from "./helpers";

test.describe("Join Group", () => {
  const suffix = uniqueSuffix();

  let owner: APIRequestContext;
  let testUser: TestUser;

  // Give tests more time since they involve API calls + UI interactions
  test.setTimeout(60000);

  /**
   * The applicant needs an account, and an account needs an invitation into a
   * group (quirk A2) — so this holding group is not one of the groups the
   * tests below join. The groups they join are made per test, by the seeded
   * owner, who is their admin and therefore the one who can approve.
   */
  test.beforeAll(async () => {
    owner = await seedApi();
    const holding = await createGroupViaApi(owner, { name: uniqueGroupName("JoinSeed") });
    testUser = await createUserViaApi(owner, {
      firstName: "Join",
      lastName: `Tester ${suffix}`,
      email: uniqueEmail("jointester"),
      intoGroup: holding.id,
    });
  });

  test("join public group without approval — instant join", async ({ page }) => {
    const name = uniqueGroupName("JoinPublic");
    const group = await createGroupViaApi(owner, { name });

    await login(page, testUser.email, testUser.password);
    await page.goto(`/grupper/${group.slug}`);

    // Click "Bliv medlem"
    await page.getByRole("button", { name: "Bliv medlem" }).click();

    // Should show "Medlem" badge
    await expect(page.getByText("Medlem", { exact: true })).toBeVisible({ timeout: 10000 });
  });

  test("join group with approval but no questions — pending status", async ({ page }) => {
    const name = uniqueGroupName("JoinApproval");
    const group = await createGroupViaApi(owner, {
      name,
      requiresApproval: true,
    });

    await login(page, testUser.email, testUser.password);
    await page.goto(`/grupper/${group.slug}`);

    await page.getByRole("button", { name: "Bliv medlem" }).click();

    // Should show pending status
    await expect(page.getByText("Anmodning sendt")).toBeVisible({ timeout: 10000 });
  });

  test("join group with questions — modal appears and submit creates pending membership", async ({ page }) => {
    const name = uniqueGroupName("JoinQuestions");
    const group = await createGroupViaApi(owner, {
      name,
      requiresApproval: true,
      applicationQuestions: ["Hvad er dit yndlingstal?", "Hvorfor vil du med?"],
    });

    await login(page, testUser.email, testUser.password);
    await page.goto(`/grupper/${group.slug}`);

    // Click "Bliv medlem"
    await page.getByRole("button", { name: "Bliv medlem" }).click();

    // Modal should appear with questions
    await expect(page.getByText("Ansøg om medlemskab")).toBeVisible();
    await expect(page.getByText("Hvad er dit yndlingstal?")).toBeVisible();
    await expect(page.getByText("Hvorfor vil du med?")).toBeVisible();

    // Fill answers
    const textareas = page.locator(".fixed textarea");
    await textareas.nth(0).fill("42");
    await textareas.nth(1).fill("Fordi det lyder fedt");

    // Submit
    await page.getByRole("button", { name: "Send ansøgning" }).click();

    // Should show pending
    await expect(page.getByText("Anmodning sendt")).toBeVisible({ timeout: 10000 });
  });

  test("admin sees application answers in admin queue", async ({ page }) => {
    const name = uniqueGroupName("AdminQueue");
    const group = await createGroupViaApi(owner, {
      name,
      requiresApproval: true,
      applicationQuestions: ["Hvem er du?"],
    });

    // Join as test user with answers
    await login(page, testUser.email, testUser.password);
    await page.goto(`/grupper/${group.slug}`);
    await page.getByRole("button", { name: "Bliv medlem" }).click();
    await expect(page.getByText("Ansøg om medlemskab")).toBeVisible();
    await page.locator(".fixed textarea").first().fill("Jeg er testeren");
    await page.getByRole("button", { name: "Send ansøgning" }).click();
    await expect(page.getByText("Anmodning sendt")).toBeVisible({ timeout: 10000 });

    // Log in as admin and check admin queue
    await loginAsSeedUser(page);
    await page.goto(`/grupper/${group.slug}/admin/anmodninger`);

    // Should see the pending member with their answer (admin queue shows display name)
    await expect(page.getByText(testUser.name)).toBeVisible({ timeout: 10000 });
    await expect(page.getByText("Hvem er du?")).toBeVisible();
    await expect(page.getByText("Jeg er testeren")).toBeVisible();
  });

  test("admin approves member — member count updates", async ({ page }) => {
    const name = uniqueGroupName("Approve");
    const group = await createGroupViaApi(owner, {
      name,
      requiresApproval: true,
    });

    // Join as test user
    await login(page, testUser.email, testUser.password);
    await page.goto(`/grupper/${group.slug}`);
    await page.getByRole("button", { name: "Bliv medlem" }).click();
    await expect(page.getByText("Anmodning sendt")).toBeVisible({ timeout: 10000 });

    // Approve as admin
    await loginAsSeedUser(page);
    await page.goto(`/grupper/${group.slug}/admin/anmodninger`);
    await expect(page.getByText(testUser.name)).toBeVisible({ timeout: 10000 });
    await page.getByRole("button", { name: `Godkend ${testUser.name}`, exact: true }).click();

    // Pending member should disappear from queue
    await expect(page.getByText("Ingen ventende anmodninger")).toBeVisible({ timeout: 10000 });
  });
});
