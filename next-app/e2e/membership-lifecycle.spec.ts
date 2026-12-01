import { test, expect, type APIRequestContext } from "@playwright/test";
import {
  composer,
  createGroupViaApi,
  createUserViaApi,
  login,
  loginAsSeedUser,
  seedApi,
  typeInComposer,
  uniqueEmail,
  uniqueGroupName,
  uniqueSuffix,
  type GroupDoc,
  type TestUser,
} from "./helpers";

test.describe.serial("Membership Lifecycle", () => {
  // Shared state across serial tests
  const suffix = uniqueSuffix();

  let owner: APIRequestContext;
  let testUser: TestUser;
  let groupA: GroupDoc;
  let groupB: GroupDoc;
  let postTitle: string;
  const consoleErrors: string[] = [];

  // Track console errors across all tests
  test.beforeEach(async ({ page }) => {
    page.on("console", (msg) => {
      if (msg.type() === "error") {
        consoleErrors.push(`[${msg.type()}] ${msg.text()}`);
      }
    });
  });

  test("Setup: create groups and test user", async () => {
    owner = await seedApi();

    /**
     * The vocabulary is the contract's: `privacyLevel`, `requiresApproval`,
     * `applicationQuestions`. `POST /groups` is `additionalProperties: false`,
     * so a legacy snake_case key is a 422 rather than an option that is
     * silently ignored — which is what a group that quietly took anyone who
     * asked would have looked like.
     */
    const [a, b] = await Promise.all([
      createGroupViaApi(owner, {
        name: uniqueGroupName("LifecycleA"),
        privacyLevel: "private_group",
        requiresApproval: true,
        applicationQuestions: [
          "Hvorfor vil du være med?",
          "Hvad kan du bidrage med?",
        ],
      }),
      createGroupViaApi(owner, {
        name: uniqueGroupName("LifecycleB"),
        privacyLevel: "private_group",
        requiresApproval: true,
      }),
    ]);
    groupA = a;
    groupB = b;

    // A PRIVATE group that requires approval would make this account pending,
    // not active — so the invitation that mints it goes into a third, public
    // holding group and the two groups above are joined through the UI, which
    // is what these tests are about.
    const holding = await createGroupViaApi(owner, { name: uniqueGroupName("LifecycleSeed") });
    testUser = await createUserViaApi(owner, {
      firstName: "Lifecycle",
      lastName: `User ${suffix}`,
      email: uniqueEmail("lifecycle"),
      intoGroup: holding.id,
    });
  });

  test("User applies to group with questions", async ({ page }) => {
    await login(page, testUser.email, testUser.password);
    await page.goto(`/grupper/${groupA.slug}`);

    await page.getByRole("button", { name: "Bliv medlem" }).click();

    // Modal should appear with both questions
    await expect(page.getByText("Ansøg om medlemskab")).toBeVisible();
    await expect(page.getByText("Hvorfor vil du være med?")).toBeVisible();
    await expect(page.getByText("Hvad kan du bidrage med?")).toBeVisible();

    // Fill answers
    const textareas = page.locator(".fixed textarea");
    await textareas.nth(0).fill("Jeg er super motiveret!");
    await textareas.nth(1).fill("Masser af erfaring.");

    // Submit
    await page.getByRole("button", { name: "Send ansøgning" }).click();

    await expect(page.getByText("Anmodning sendt")).toBeVisible({
      timeout: 10000,
    });
  });

  test("User applies to group without questions", async ({ page }) => {
    await login(page, testUser.email, testUser.password);
    await page.goto(`/grupper/${groupB.slug}`);

    await page.getByRole("button", { name: "Bliv medlem" }).click();

    // No modal — instant pending status
    await expect(page.getByText("Anmodning sendt")).toBeVisible({
      timeout: 10000,
    });
  });

  test("User creates a new group", async ({ page }) => {
    await login(page, testUser.email, testUser.password);
    await page.goto("/grupper/opret?start=hurtig");

    const name = uniqueGroupName("UserGroup");
    await page.getByPlaceholder("Giv din gruppe et navn").fill(name);
    await page
      .getByPlaceholder("Beskriv hvad gruppen handler om")
      .fill("Min egen gruppe");

    // Select private (exact match to avoid matching "Privatliv")
    await page.getByText("Privat", { exact: true }).click();

    await page.getByRole("button", { name: "Opret gruppe" }).click();

    // Should redirect to the new group page
    await page.waitForURL(/\/grupper\//);
    await expect(page.getByText(name)).toBeVisible();

  });

  test("Admin approves application in Group A", async ({ page }) => {
    await loginAsSeedUser(page);
    await page.goto(`/grupper/${groupA.slug}/admin/anmodninger`);

    // Assert pending member visible with answers (admin queue shows display name)
    await expect(page.getByText(testUser.name)).toBeVisible({
      timeout: 10000,
    });
    await expect(page.getByText("Hvorfor vil du være med?")).toBeVisible();
    await expect(page.getByText("Jeg er super motiveret!")).toBeVisible();
    await expect(page.getByText("Hvad kan du bidrage med?")).toBeVisible();
    await expect(page.getByText("Masser af erfaring.")).toBeVisible();

    // Approve
    await page.getByRole("button", { name: `Godkend ${testUser.name}`, exact: true }).click();

    await expect(page.getByText("Ingen ventende anmodninger")).toBeVisible({
      timeout: 10000,
    });
  });

  test("Admin rejects application in Group B", async ({ page }) => {
    await loginAsSeedUser(page);
    await page.goto(`/grupper/${groupB.slug}/admin/anmodninger`);

    await expect(page.getByText(testUser.name)).toBeVisible({
      timeout: 10000,
    });

    // Reject
    await page.getByRole("button", { name: `Afvis ${testUser.name}`, exact: true }).click();

    await expect(page.getByText("Ingen ventende anmodninger")).toBeVisible({
      timeout: 10000,
    });
  });

  test("User can access approved group", async ({ page }) => {
    await login(page, testUser.email, testUser.password);
    await page.goto(`/grupper/${groupA.slug}`);

    // Should be a member
    await expect(page.getByText("Medlem", { exact: true })).toBeVisible({
      timeout: 10000,
    });

    // Should NOT see join button
    await expect(
      page.getByRole("button", { name: "Bliv medlem" })
    ).not.toBeVisible();

    // Should see post composer prompt
    await expect(
      page.getByText("Lav et nyt opslag i gruppen")
    ).toBeVisible();
  });

  test("User cannot access rejected group", async ({ page }) => {
    await login(page, testUser.email, testUser.password);
    await page.goto(`/grupper/${groupB.slug}`);

    // Should see join button (membership was removed)
    await expect(
      page.getByRole("button", { name: "Bliv medlem" })
    ).toBeVisible({ timeout: 10000 });

    // Should NOT see member badge
    await expect(
      page.getByText("Medlem", { exact: true })
    ).not.toBeVisible();
  });

  test("User creates a post", async ({ page }) => {
    await login(page, testUser.email, testUser.password);
    await page.goto(`/grupper/${groupA.slug}`);

    // Click composer prompt
    await page.getByText("Lav et nyt opslag i gruppen").click();

    // Toggle the title field (hidden by default)
    await page.getByRole("button", { name: "Titel" }).click();

    postTitle = `Testopslag ${suffix}`;
    // The TITLE is a real form control; the BODY is a contentEditable.
    await page.getByPlaceholder("Titel på dit opslag...").fill(postTitle);
    await typeInComposer(
      page,
      "Hvad vil du dele med gruppen?",
      "Dette er et testopslag med noget indhold.",
    );

    await page.getByRole("button", { name: "Slå op" }).click();

    // Post should appear in the feed
    await expect(page.getByText(postTitle)).toBeVisible({ timeout: 10000 });
  });

  test("User adds a comment", async ({ page }) => {
    await login(page, testUser.email, testUser.password);
    await page.goto(`/grupper/${groupA.slug}`);

    // Click through to the post detail
    await page.getByText(postTitle).click();
    await page.waitForURL(/\/opslag\//, { timeout: 10000 });
    await page.waitForLoadState("domcontentloaded");

    // The comment box is `RichTextInput` too — a `<div role="textbox">` with a
    // `data-placeholder`, so `input[placeholder^=…]` matches nothing.
    await typeInComposer(page, "Skriv en kommentar...", "Min første kommentar!");
    await composer(page, "Skriv en kommentar...").press("ControlOrMeta+Enter");

    await expect(page.getByText("Min første kommentar!")).toBeVisible({
      timeout: 10000,
    });
  });

  test("User replies to the comment", async ({ page }) => {
    await login(page, testUser.email, testUser.password);
    await page.goto(`/grupper/${groupA.slug}`);

    // Navigate to the post detail
    await page.getByText(postTitle).click();
    await page.waitForURL(/\/opslag\//, { timeout: 10000 });
    await page.waitForLoadState("domcontentloaded");

    // Wait for comment to load
    await expect(page.getByText("Min første kommentar!")).toBeVisible({
      timeout: 10000,
    });

    // Click reply on the comment
    await page.getByText("Svar").first().click();

    // Fill reply and submit with Ctrl/Cmd+Enter
    await typeInComposer(page, "Skriv et svar...", "Et svar på kommentaren.");
    await composer(page, "Skriv et svar...").press("ControlOrMeta+Enter");

    // Replies collapse by default — wait for the reply count button to appear
    await expect(page.getByText(/\d+ svar/)).toBeVisible({ timeout: 10000 });

    // Expand replies to verify the text
    await page.getByText(/\d+ svar/).click();
    await expect(page.getByText("Et svar på kommentaren.")).toBeVisible({
      timeout: 10000,
    });
  });

  test("User adds a reaction", async ({ page }) => {
    await login(page, testUser.email, testUser.password);
    await page.goto(`/grupper/${groupA.slug}`);

    // Navigate to the post detail
    await page.getByText(postTitle).click();
    await page.waitForURL(/\/opslag\//, { timeout: 10000 });
    await page.waitForLoadState("domcontentloaded");

    // Open the reaction picker by clicking "Reagér"
    await page.getByText("Reagér").first().click();

    // Click heart reaction
    await page.getByText("Elsker").click();

    // Assert reaction label shows up (the button text changes to the selected reaction)
    await expect(page.getByText("Elsker").first()).toBeVisible({ timeout: 10000 });
  });

  test("No unexpected console errors", async () => {
    // Filter known noise (e.g. third-party scripts, dev warnings)
    const unexpected = consoleErrors.filter(
      (e) =>
        !e.includes("Failed to load resource") &&
        !e.includes("favicon") &&
        !e.includes("hydration")
    );

    expect(
      unexpected,
      `Unexpected console errors:\n${unexpected.join("\n")}`
    ).toHaveLength(0);
  });
});
