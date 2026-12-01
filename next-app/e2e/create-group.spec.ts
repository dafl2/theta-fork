import { test, expect } from "@playwright/test";
// `loginAsAdmin` is gone with the Discourse admin API: `/api/v1` has no admin
// arm, and the seeded fixture owner is an ordinary account that happens to own
// what it creates.
import { loginAsSeedUser, uniqueGroupName } from "./helpers";

test.describe("Create Group", () => {
  test("logged-in user sees 'Opret gruppe' button on /grupper", async ({ page }) => {
    await loginAsSeedUser(page);
    await page.goto("/grupper");
    await expect(page.getByRole("link", { name: /opret gruppe/i }).first()).toBeVisible();
  });

  test("creates a public group without approval from Hurtig oprettelse", async ({ page }) => {
    await loginAsSeedUser(page);
    await page.goto("/grupper/opret");
    await page.getByText("Hurtig oprettelse").click();

    const name = uniqueGroupName("Offentlig");
    await page.getByLabel("Gruppenavn").fill(name);
    await page.getByLabel("Om gruppen").fill("En testgruppe");
    await page.getByRole("radio", { name: /^Offentlig/ }).check();

    await page.getByRole("button", { name: "Opret gruppe", exact: true }).click();

    await page.waitForURL(/\/grupper\/(?!opret)/);
    await expect(page.getByRole("heading", { name: name })).toBeVisible();
  });

  test("creates a forening with its Bestyrelsen and a rule, Trin for trin", async ({ page }) => {
    await loginAsSeedUser(page);
    await page.goto("/grupper/opret");
    await page.getByText("Trin for trin").click();

    const name = uniqueGroupName("Forening");
    await page.getByText("En forening").click();
    await page.getByRole("button", { name: "Næste" }).click();
    await page.getByLabel("Gruppenavn").fill(name);
    // Synlighed, Placering, Gruppechat as the kind set them up.
    for (let i = 0; i < 4; i++) await page.getByRole("button", { name: "Næste" }).click();
    await expect(page.getByLabel("Undergruppens navn")).toHaveValue("Bestyrelsen");
    await page.getByRole("button", { name: "Næste" }).click();
    await page.getByRole("button", { name: "Næste" }).click();
    await page.getByRole("button", { name: "Tilføj regel" }).click();
    await page.getByLabel("Regel 1").fill("Vær venlig");
    await page.getByRole("button", { name: "Næste" }).click();

    await page.getByRole("button", { name: "Opret gruppe", exact: true }).click();
    await expect(page.getByText(`${name} er oprettet`)).toBeVisible();
    await page.getByRole("link", { name: "Gå til gruppen" }).click();

    await page.waitForURL(/\/grupper\/(?!opret)/);
    await expect(page.getByRole("heading", { name: name })).toBeVisible();
  });

  test("logged-out user sees auth guard on /grupper/opret", async ({ page }) => {
    await page.goto("/grupper/opret");
    await expect(page.getByText(/logget ind/i)).toBeVisible();
  });
});
