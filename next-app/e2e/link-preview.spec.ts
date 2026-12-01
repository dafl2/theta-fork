import { test, expect, type APIRequestContext, type Page } from "@playwright/test";
import {
  createGroupViaApi,
  createPostViaApi,
  createUserViaApi,
  login,
  seedApi,
  uniqueEmail,
  uniqueGroupName,
  uniqueSuffix,
  type GroupDoc,
  type TestUser,
} from "./helpers";

const MOCK_OG_DATA = {
  title: "Example Domain",
  description: "This domain is for use in illustrative examples.",
  image: "https://www.example.com/og-image.png",
  favicon: "https://www.example.com/favicon.ico",
  url: "https://www.example.com/",
};

/**
 * Mock /api/og at the JS level using addInitScript.
 * page.route() doesn't intercept same-origin fetch in this Next.js setup,
 * so we patch window.fetch directly.
 */
async function mockOgApi(page: Page, data: typeof MOCK_OG_DATA | null) {
  const mockJson = JSON.stringify(data);
  const shouldFail = data === null;
  await page.addInitScript(
    ({ mockJson, shouldFail }) => {
      const originalFetch = window.fetch;
      window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
        const url =
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.toString()
              : input.url;
        if (url.includes("/api/og")) {
          if (shouldFail) {
            return new Response(JSON.stringify({ error: "Fetch failed" }), {
              status: 502,
              headers: { "content-type": "application/json" },
            });
          }
          return new Response(mockJson, {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        return originalFetch(input, init);
      };
    },
    { mockJson, shouldFail }
  );
}

test.describe.serial("Link Preview Cards", () => {
  const suffix = uniqueSuffix();

  let owner: APIRequestContext;
  let group: GroupDoc;
  let user: TestUser;
  let postId: number;

  test.setTimeout(60000);

  test("Setup: create user, group, and post with a link", async () => {
    owner = await seedApi();
    group = await createGroupViaApi(owner, {
      name: uniqueGroupName("LinkPreview"),
      privacyLevel: "public_group",
    });

    user = await createUserViaApi(owner, {
      firstName: "Link",
      lastName: `Preview Tester ${suffix}`,
      email: uniqueEmail("linkprev"),
      intoGroup: group.id,
    });

    /**
     * A URL ON ITS OWN LINE, written by the USER whose browser then reads it.
     *
     * THE ONEBOX IS GONE. Discourse rewrote a bare link into
     * `<a class="onebox">Page Title</a>` server-side; `lib/markdown.ts` renders
     * markdown and nothing else, so the anchor keeps the URL as its text and
     * the rich card is built CLIENT-side from `/api/og` — which is exactly
     * what these tests mock and assert on.
     */
    const post = await createPostViaApi(user.api, group.id, {
      title: `Link preview test ${suffix}`,
      bodyMarkdown: `Check out this site\n\nhttps://www.example.com/`,
    });
    postId = post.id;
  });

  test("Post with onebox link shows a LinkPreview card in feed", async ({
    page,
  }) => {
    await mockOgApi(page, MOCK_OG_DATA);

    await login(page, user.email, user.password);
    await page.goto(`/grupper/${group.slug}`);
    await page.waitForLoadState("domcontentloaded");

    // The link preview card should appear with the OG title
    const previewCard = page
      .locator('a[href="https://www.example.com/"]')
      .filter({ has: page.locator("text=Example Domain") });
    await expect(previewCard.first()).toBeVisible({ timeout: 15000 });

    // Should show the domain name
    await expect(page.getByText("example.com").first()).toBeVisible();

    // Should show the OG description
    await expect(
      page
        .getByText("This domain is for use in illustrative examples.")
        .first()
    ).toBeVisible();
  });

  test("Post detail view shows LinkPreview card", async ({ page }) => {
    await mockOgApi(page, MOCK_OG_DATA);

    await login(page, user.email, user.password);
    await page.goto(`/grupper/${group.slug}/opslag/${postId}`);
    await page.waitForLoadState("domcontentloaded");

    // LinkPreview card should show with title
    const previewCard = page
      .locator('a[href="https://www.example.com/"]')
      .filter({ has: page.locator("text=Example Domain") });
    await expect(previewCard.first()).toBeVisible({ timeout: 15000 });

    // The link stays in the body, hyperlinked — but showing the URL itself
    // rather than the page title Discourse's onebox substitutes in.
    const bodyDiv = page.locator(".prose");
    if ((await bodyDiv.count()) > 0) {
      const bodyHtml = await bodyDiv.first().innerHTML();
      expect(bodyHtml).toContain(">https://www.example.com/</a>");
      expect(bodyHtml).not.toContain(">Example Domain</a>");
    }
  });

  test("LinkPreview shows fallback link on /api/og failure", async ({
    page,
  }) => {
    await mockOgApi(page, null);

    await login(page, user.email, user.password);
    await page.goto(`/grupper/${group.slug}`);
    await page.waitForLoadState("domcontentloaded");

    // Should show a fallback link with the domain name
    const fallbackLink = page
      .locator('a[href="https://www.example.com/"]')
      .filter({ hasText: "example.com" });
    await expect(fallbackLink.first()).toBeVisible({ timeout: 15000 });

    // Should NOT show the OG title (since /api/og failed)
    await expect(page.getByText("Example Domain")).toHaveCount(0);
  });

  test("YouTube links are NOT shown as LinkPreview cards", async ({
    page,
  }) => {
    // Create a post with a YouTube URL
    const ytPost = await createPostViaApi(user.api, group.id, {
      title: `YouTube test ${suffix}`,
      bodyMarkdown: `Watch this video\n\nhttps://www.youtube.com/watch?v=dQw4w9WgXcQ`,
    });

    // Track /api/og calls — YouTube URLs should NOT trigger them. The signal
    // crosses back via a body attribute (read at the end of the test), since
    // the interceptor below runs in the page, not here.
    await page.addInitScript(() => {
      const originalFetch = window.fetch;
      window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
        const url =
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.toString()
              : input.url;
        if (url.includes("/api/og")) {
          const params = new URLSearchParams(url.split("?")[1]);
          const target = params.get("url") ?? "";
          if (
            target.includes("youtube.com") ||
            target.includes("youtu.be")
          ) {
            // Signal via a DOM element so the test can check
            document.body.setAttribute("data-og-youtube-called", "true");
          }
          return new Response(
            JSON.stringify({
              title: "Mock",
              description: null,
              image: null,
              favicon: null,
              url: target,
            }),
            { status: 200, headers: { "content-type": "application/json" } }
          );
        }
        return originalFetch(input, init);
      };
    });

    await login(page, user.email, user.password);
    await page.goto(`/grupper/${group.slug}/opslag/${ytPost.id}`);
    await page.waitForLoadState("domcontentloaded");

    // Wait for the page to settle
    await page.waitForTimeout(3000);

    // Check that /api/og was NOT called for a YouTube URL
    const ytOgCalled = await page.evaluate(() =>
      document.body.getAttribute("data-og-youtube-called")
    );
    expect(ytOgCalled).toBeNull();
  });
});
