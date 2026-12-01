import { test, expect, type APIRequestContext } from "@playwright/test";
import {
  API,
  composer,
  createGroupViaApi,
  createUserViaApi,
  login,
  mentionOption,
  seedApi,
  typeInComposer,
  uniqueEmail,
  uniqueGroupName,
  uniqueSuffix,
  type GroupDoc,
  type TestUser,
} from "./helpers";

/**
 * @-MENTIONS — a person is an ID and a DISPLAY NAME, and nothing else
 *
 * THIS FILE USED TO BE A HANDLE TEST. It created users with
 * `POST http://localhost:4200/users.json`, looked them up at
 * `GET /u/{username}.json`, logged in with `login(page, user.username)`,
 * asserted that the composer inserted `@DisplayName` and NOT `@username`, that
 * a comment typed as the raw text `@{username}` was converted to a mention on
 * reload, and that the resulting anchor's href contained `/profil/` and not
 * `/u/`. Half of those assertions were about a field that no longer exists.
 *
 * RULINGS O-21/O-22 TOOK `username` OFF THE WIRE. `UserSummary` is
 * `{id, name, avatar}`; the login field takes an email only; `MentionDropdown`
 * holds an id and a display name; the editor writes the chip
 * `<span class="theta-mention" data-user-id="42">@Name</span>` and serialises
 * it to `@[42]`; `lib/markdown.ts` renders that to
 * `<a class="mention" href="/profil/42" data-user-id="42">@Name</a>`.
 *
 * So "not `@username`" is no longer the interesting property — there is no
 * handle to accidentally emit. The property worth pinning, and the one these
 * tests now assert, is that THE ID SURVIVES END TO END: the id the dropdown
 * handed the editor is the id in the stored anchor and the id in the profile
 * link the reader clicks. Ten accounts in the migrated corpus carry a numeric
 * HANDLE equal to a DIFFERENT account's id, which is exactly why a mention
 * resolved by name would open a stranger's profile.
 *
 * THE COMPOSER IS NOT A `<textarea>` any more either — see `composer()` in
 * `helpers.ts`. `pressSequentially` on a `.fixed textarea` matched nothing.
 */

/** The closed box on the group page that opens the composer, and the write field's placeholder inside it. */
const POST_PROMPT = "Lav et nyt opslag i gruppen";
const POST_PLACEHOLDER = "Hvad vil du dele med gruppen?";
const COMMENT_PLACEHOLDER = "Skriv en kommentar...";

test.describe.serial("@Mention System", () => {
  const suffix = uniqueSuffix();
  // Distinct FIRST NAMES: the dropdown ranks on the display name and a shared
  // prefix would make "which row is this" a coin toss.
  const AUTHOR_FIRST = "Alfa";
  const TARGET_FIRST = "Bravo";
  const BODY_MARKER = `omtale-test ${suffix}`;

  let owner: APIRequestContext;
  let group: GroupDoc;
  let author: TestUser;
  let target: TestUser;
  let postId = 0;

  test.setTimeout(90_000);

  test.beforeAll(async () => {
    owner = await seedApi();
    group = await createGroupViaApi(owner, { name: uniqueGroupName("Mentions") });

    /**
     * REGISTRATION IS INVITE-ONLY AND THE INVITE IS GROUP-SCOPED (quirk A2),
     * so creating the account and putting it in the group are ONE act — the
     * legacy pair of `POST /users.json` + `POST /theta/groups/{id}/invite`
     * has no equivalent and needs none.
     */
    author = await createUserViaApi(owner, {
      firstName: AUTHOR_FIRST,
      lastName: `Forfatter ${suffix}`,
      email: uniqueEmail("mentionauth"),
      intoGroup: group.id,
    });
    target = await createUserViaApi(owner, {
      firstName: TARGET_FIRST,
      lastName: `Modtager ${suffix}`,
      email: uniqueEmail("mentiontgt"),
      intoGroup: group.id,
    });
  });

  test("the dropdown offers a group member when you type @", async ({ page }) => {
    await login(page, author.email, author.password);
    await page.goto(`/grupper/${group.slug}`);

    await page.getByText(POST_PROMPT).click();
    await expect(page.getByRole("heading", { name: "Opret opslag" })).toBeVisible();

    await typeInComposer(page, POST_PLACEHOLDER, "Hej @Bravo", { delay: 60 });

    await expect(mentionOption(page, target.name).first()).toBeVisible({ timeout: 10_000 });
  });

  test("selecting a candidate inserts an ID-addressed chip", async ({ page }) => {
    await login(page, author.email, author.password);
    await page.goto(`/grupper/${group.slug}`);

    await page.getByText(POST_PROMPT).click();
    await typeInComposer(page, POST_PLACEHOLDER, "@Bravo", { delay: 60 });
    await mentionOption(page, target.name).first().click();

    /**
     * The chip carries the ID. `getRaw()` serialises it to `@[id]`, which is
     * the ONLY spelling the migrated editor can emit — there is no handle in
     * the dropdown's data to fall back to.
     */
    const chip = composer(page, POST_PLACEHOLDER).locator(
      `span.theta-mention[data-user-id="${target.user.id}"]`,
    );
    await expect(chip).toHaveCount(1);
    await expect(chip).toHaveText(`@${target.name}`);
  });

  test("a composed mention is stored as an id anchor and rendered as one", async ({ page }) => {
    await login(page, author.email, author.password);
    await page.goto(`/grupper/${group.slug}`);

    await page.getByText(POST_PROMPT).click();
    await typeInComposer(page, POST_PLACEHOLDER, `${BODY_MARKER} @Bravo`, { delay: 60 });
    await mentionOption(page, target.name).first().click();
    await typeInComposer(page, POST_PLACEHOLDER, "velkommen til gruppen!", {
      focus: false,
    });

    // `POST /api/v1/groups/{ref}/posts` — 201, and the created post IS the
    // `data` of the answer, so there is no second read to find its id.
    const created = page.waitForResponse(
      (res) =>
        res.request().method() === "POST" &&
        new URL(res.url()).pathname.endsWith("/posts") &&
        new URL(res.url()).pathname.startsWith(`${API}/groups/`),
      { timeout: 20_000 },
    );
    await page.getByRole("button", { name: "Slå op" }).click();

    const response = await created;
    expect(
      response.status(),
      `create post: ${(await response.text()).slice(0, 300)}`,
    ).toBe(201);
    const card = (await response.json()).data as { id: number; bodyHtml: string };
    postId = card.id;

    /**
     * THE STORED ANCHOR. `bodyHtml` is rendered ONCE at write time by
     * `lib/markdown.ts` and stored — mentions are not re-derived from cooked
     * HTML on every read any more, which is what used to let the notification
     * and the rendering disagree.
     */
    expect(card.bodyHtml, "the mention is linkified at write time").toContain(
      `href="/profil/${target.user.id}"`,
    );
    expect(card.bodyHtml).toContain(`data-user-id="${target.user.id}"`);
    expect(card.bodyHtml, "the reader sees the person, not a handle").toContain(
      `@${target.name}`,
    );

    await expect(page.getByRole("heading", { name: "Opret opslag" })).toBeHidden({
      timeout: 15_000,
    });
    await expect(page.getByText(BODY_MARKER).first()).toBeVisible({ timeout: 15_000 });
  });

  test("the post page renders the mention as a link to /profil/{id}", async ({ page }) => {
    expect(postId, "the composing test must run first — this describe is serial").toBeTruthy();

    await login(page, author.email, author.password);
    await page.goto(`/opslag/${postId}`);

    const mention = page.locator("a.mention").first();
    await expect(mention).toBeVisible({ timeout: 15_000 });

    /**
     * THE EXACT HREF, not "contains /profil/ and not /u/".
     *
     * `PostHtml` re-points every mention anchor at `/profil/{data-user-id}`
     * before rendering, precisely because nine stored anchors in the corpus
     * carry a `/profil/{handle}` segment that does NOT identify the person the
     * `data-user-id` names. Asserting the substring `/profil/` would pass on
     * exactly the anchor that bug produces.
     */
    await expect(mention).toHaveAttribute("href", `/profil/${target.user.id}`);
    await expect(mention).toHaveText(`@${target.name}`);
  });

  test("a mention written in a comment resolves the same way", async ({ page }) => {
    expect(postId, "the composing test must run first — this describe is serial").toBeTruthy();

    await login(page, author.email, author.password);
    await page.goto(`/opslag/${postId}`);

    const comment = `God kommentar ${suffix}`;
    await typeInComposer(page, COMMENT_PLACEHOLDER, `${comment} @Bravo`, { delay: 60 });
    await mentionOption(page, target.name).first().click();
    await composer(page, COMMENT_PLACEHOLDER).press("ControlOrMeta+Enter");

    await expect(page.getByText(comment).first()).toBeVisible({ timeout: 15_000 });

    // Read it back from the server rather than trusting the optimistic row.
    const res = await owner.get(`${API}/posts/${postId}/comments?limit=100`);
    expect(res.status(), "GET the post's comments").toBe(200);
    const body = (await res.json()) as { data: { bodyHtml: string }[] };
    const withMention = body.data.filter((c) =>
      c.bodyHtml.includes(`data-user-id="${target.user.id}"`),
    );
    expect(
      withMention.length,
      "the comment's mention must have resolved to a `post_mentions` row, " +
        "not been stored as the inert literal `@[id]`",
    ).toBeGreaterThan(0);
    expect(withMention[0].bodyHtml).toContain(`href="/profil/${target.user.id}"`);
  });

  test("no handle and no avatar_template reach the client", async () => {
    /**
     * THE FIELDS THAT ARE GONE. `username` and `avatar_template` were on every
     * legacy user payload; `UserSummary` is `{id, name, avatar}` and `Avatar`
     * carries ready-made rendition URLs instead of a `{size}` template the
     * client had to interpolate. A serializer that re-added either would
     * revive the handle-addressed profile bug this whole file is about.
     */
    const res = await owner.get(`${API}/users?inGroup=${group.id}&limit=100`);
    expect(res.status(), "GET the group's people").toBe(200);
    const text = await res.text();
    expect(text, "`username` is off the wire (O-21/O-22)").not.toContain('"username"');
    expect(text, "`avatar_template` is off the wire").not.toContain("avatar_template");

    const listing = JSON.parse(text) as { data: { id: number; name: string | null }[] };
    expect(listing.data.map((u) => u.id)).toContain(target.user.id);
  });
});
