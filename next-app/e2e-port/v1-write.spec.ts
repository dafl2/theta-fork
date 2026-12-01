import { test, expect } from "@playwright/test";
import { sharedApi, authPage } from "./helpers";

/**
 * THE BROWSER-SHAPED WRITE PATH, on /api/v1.
 *
 * This file exists because of a bug the rest of the suite could not have caught.
 * Posting from the group page failed in a real browser with
 * `403 clientHeaderRequired`, while every write spec passed — because those
 * specs drive Playwright's APIRequestContext, which sends no `Origin` header,
 * exactly like curl. The server's origin check only runs when an `Origin` is
 * present, so the whole suite took the anonymous-client path and never the
 * browser one.
 *
 * The rule for anything added here: if a real browser would send a header, the
 * test must send it too, or the test is checking a different code path than the
 * one users take.
 */
const GROUP = { slug: "albumklubben", name: "Albumklubben" };
const MARK = "e2e-v1-write";

test("a member can post from the group page in a real browser", async ({
  page,
}) => {
  await authPage(page);
  await page.goto(`/grupper/${GROUP.slug}`);
  await page.waitForLoadState("networkidle");

  // Fail loudly on the exact shape of the bug rather than on a timeout.
  const refusals: string[] = [];
  page.on("response", (r) => {
    if (r.url().includes("/api/v1/") && r.status() === 403) {
      refusals.push(`${r.status()} ${r.request().method()} ${r.url()}`);
    }
  });

  const body = `${MARK}: skrevet fra browseren ${Date.now()}`;

  // The inline composer is a BUTTON that opens a modal; the editor and its
  // placeholder only exist AFTER it opens. Looking for the editor first finds nothing
  // and reads as a missing element rather than a closed composer.
  await page
    .getByRole("button", { name: /Lav et nyt opslag i gruppen/i })
    .click();

  // Both the composer and every comment box are contenteditable role=textbox
  // divs. The comment boxes are the ones carrying a "Skriv en kommentar..."
  // placeholder, so excluding those leaves the composer's own editor — which has
  // no placeholder attribute of its own (its prompt is rendered as a sibling).
  const editor = page
    .locator('[contenteditable="true"]:not([data-placeholder*="kommentar" i])')
    .last();
  await expect(editor).toBeVisible({ timeout: 15000 });

  // No click first: opening the modal puts the caret in the write field
  // (OSO-402), so typing lands there. That this passes IS the assertion — it
  // used to need `editor.click()` because focus stayed on the inline composer
  // behind the overlay.
  await expect(editor).toBeFocused();
  await page.keyboard.type(body);

  const submit = page.getByRole("button", { name: /^Opret opslag$/i }).last();
  await expect(submit).toBeEnabled({ timeout: 10000 });
  await submit.click();

  await expect(page.getByText(body, { exact: false }).first()).toBeVisible({
    timeout: 25000,
  });

  expect(
    refusals,
    "a /api/v1 mutation was refused — this is the clientHeaderRequired/Origin bug",
  ).toEqual([]);
});

test("the v1 write path accepts a browser Origin and refuses a foreign one", async () => {
  const request = await sharedApi();
  const base = new URL(test.info().project.use.baseURL as string).origin;

  const post = (origin: string | null) =>
    request.post(`/api/v1/groups/${GROUP.slug}/posts`, {
      headers: {
        "content-type": "application/json",
        "x-theta-client": "theta-web/0.8.0",
        "idempotency-key": `${MARK}-${origin ?? "none"}-${Date.now()}`,
        ...(origin ? { origin } : {}),
      },
      data: { bodyMarkdown: `${MARK}: origin ${origin ?? "(none)"}` },
    });

  // The site's own origin — what a browser sends. This is the case that broke.
  expect((await post(base)).status(), "own origin must be accepted").toBe(201);

  // No Origin at all: curl and the Expo binary send none, and the custom
  // X-Theta-Client header is what a cross-site form cannot forge. Deliberate.
  expect(
    (await post(null)).status(),
    "absent origin is allowed by design",
  ).toBe(201);

  // Someone else's origin must be refused outright.
  expect(
    (await post("https://evil.example")).status(),
    "a foreign origin must be refused",
  ).toBe(403);
});
