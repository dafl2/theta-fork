import { test, expect, type APIRequestContext } from "@playwright/test";
import {
  createGroupViaApi,
  createUserViaApi,
  login,
  seedApi,
  typeInComposer,
  uniqueEmail,
  uniqueGroupName,
  uniqueSuffix,
  type GroupDoc,
  type TestUser,
} from "./helpers";

test.describe("Group Lifecycle", () => {
  const suffix = uniqueSuffix();

  let owner: APIRequestContext;
  let holding: GroupDoc;
  let testUser: TestUser;

  test.setTimeout(60000);

  /**
   * THE HOLDING GROUP EXISTS ONLY SO THE ACCOUNT CAN.
   *
   * Registration is invite-only (quirk A2) and an invitation is group-scoped,
   * so there is no way to mint an account that belongs to nothing. This spec
   * needs a person, not a membership; the group it lands in is not the one the
   * test then creates through the wizard.
   *
   * IT IS NO LONGER INCIDENTAL, THOUGH. The account comes out an ordinary
   * MEMBER of it — not its admin — which is exactly the principal the leave
   * test below needs, and the one the wizard cannot produce.
   */
  test.beforeAll(async () => {
    owner = await seedApi();
    holding = await createGroupViaApi(owner, { name: uniqueGroupName("LifecycleSeed") });
    testUser = await createUserViaApi(owner, {
      firstName: "Lifecycle",
      lastName: `Tester ${suffix}`,
      email: uniqueEmail("lifecycletester"),
      intoGroup: holding.id,
    });
  });

  test("create a group, post in it, and be refused the leave that would strand it", async ({ page }) => {
    await login(page, testUser.email, testUser.password);

    // --- Create a group via the wizard UI ---
    await page.goto("/grupper/opret?start=hurtig");
    const groupName = uniqueGroupName("Livscyklus");
    await page.getByPlaceholder("Giv din gruppe et navn").fill(groupName);
    await page.getByPlaceholder("Beskriv hvad gruppen handler om").fill("En test af hele livscyklus");

    await page.getByRole("button", { name: "Opret gruppe" }).click();

    // Verify redirect to the new group page
    await page.waitForURL(/\/grupper\//, { timeout: 15000 });
    await expect(page.getByRole("heading", { name: groupName })).toBeVisible({ timeout: 10000 });

    // --- Post something in the group ---
    await page.getByText("Lav et nyt opslag i gruppen").click();
    await expect(page.getByText("Opret opslag")).toBeVisible();

    const postText = `Livscyklus opslag ${suffix}`;
    await typeInComposer(page, "Hvad vil du dele med gruppen?", postText);
    await page.getByRole("button", { name: "Slå op" }).click();

    // Wait for modal to close
    await expect(page.locator(".fixed").getByText("Opret opslag")).not.toBeVisible({ timeout: 15000 });

    // Verify post appears in feed
    await expect(page.getByText(postText).first()).toBeVisible({ timeout: 15000 });

    /**
     * --- The way out is offered, and the server is the one that says no ---
     *
     * NOTHING BELOW IS CONDITIONAL, AND THAT IS THE POINT. This step used to
     * read `if (await leaveButton.isVisible().catch(() => false))` around
     * every assertion — a gate that passes whether or not the control exists.
     * It never existed: `useLeaveGroup` shipped with the port and no screen
     * called it (OSO-421), and this test went green for every one of those
     * months. A branch that cannot fail is not coverage.
     *
     * The wizard makes this account the group's ADMIN, so the badge reads
     * "Administrator" — and it is the SOLE admin, which is the interesting
     * half: `can.leave` is true for anyone holding an active membership, so
     * the control IS offered, and `409 lastAdmin` (G11) is what stops the
     * group being stranded. The client does not re-derive that count.
     */
    const badge = page.getByRole("button", { name: "Administrator", exact: true });
    await expect(badge).toBeVisible({ timeout: 10000 });
    await badge.click();

    const leaveItem = page.getByRole("menuitem", { name: "Forlad gruppen" });
    await expect(leaveItem).toBeVisible({ timeout: 5000 });
    await leaveItem.click();

    // The confirm step is a Dialog — `window.confirm` is banned by the ratchet.
    await expect(page.getByRole("heading", { name: "Forlad gruppen?" })).toBeVisible({ timeout: 5000 });
    await page.getByRole("button", { name: "Forlad gruppen", exact: true }).click();

    await expect(page.getByRole("alert")).toContainText("mindst én administrator", { timeout: 10000 });
    // Still a member, and still an admin: the refusal changed nothing.
    await expect(badge).toBeVisible();
  });

  /**
   * THE ORDINARY CASE, END TO END. A plain member of a group they did not
   * create presses the badge, confirms, and the header flips back to the join
   * path — which is the only observable proof the DELETE landed.
   */
  test("a member leaves a group from the membership menu", async ({ page }) => {
    await login(page, testUser.email, testUser.password);
    await page.goto(`/grupper/${holding.slug}`);

    await expect(page.getByRole("heading", { name: holding.name })).toBeVisible({ timeout: 15000 });

    const badge = page.getByRole("button", { name: "Medlem", exact: true });
    await expect(badge).toBeVisible({ timeout: 10000 });
    await badge.click();

    const leaveItem = page.getByRole("menuitem", { name: "Forlad gruppen" });
    await expect(leaveItem).toBeVisible({ timeout: 5000 });
    await leaveItem.click();

    await expect(page.getByRole("heading", { name: "Forlad gruppen?" })).toBeVisible({ timeout: 5000 });
    await page.getByRole("button", { name: "Forlad gruppen", exact: true }).click();

    // The group is public and requires no approval, so `can.join` comes back
    // true and the button says so outright.
    await expect(page.getByRole("button", { name: "Bliv medlem", exact: true })).toBeVisible({ timeout: 15000 });
    await expect(badge).toHaveCount(0);
  });
});
