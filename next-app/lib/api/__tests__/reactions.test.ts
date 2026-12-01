// @vitest-environment jsdom
import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { getEmojiFrequencies, getReactors } from "../reactions";

/**
 * "FREQUENTLY USED" IS GROUP-SCOPED ON THE WIRE, NOT ONLY IN THE CLIENT
 *
 * `GET /me/emoji-frequencies` takes `?groups=1,2`, and its own description
 * says what omitting it means: "OMITTING it means standard emoji only". The
 * server implements exactly that — `parseGroupSet(undefined)` yields `[]`,
 * `emojiFrequencyPage` is called with `allowedCustom: []`, and the query is
 * narrowed to `isNull(customEmojiUrl)`.
 *
 * So the shipped call — no `groups` at all, under a comment claiming v1
 * "applies that visibility itself" — could never return a custom emoji, and
 * a group that leans on its own `:tak:` had it pushed two clicks deeper
 * behind "+" forever. The scope is a parameter; it is sent.
 */

const server = setupServer();
const meta = { requestId: "req_test" };

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

let seen: URL | null = null;

function frequencyRoute() {
  return http.get("/api/v1/me/emoji-frequencies", ({ request }) => {
    const url = new URL(request.url);
    seen = url;

    // The route's own rule: an empty/absent set means standard emoji only.
    const groups = (url.searchParams.get("groups") ?? "")
      .split(",")
      .filter(Boolean)
      .map(Number);
    const rows = [
      { emoji: "👍", url: null, count: 9 },
      ...(groups.includes(10) ? [{ emoji: "tak", url: "/tak.png", count: 40 }] : []),
    ];
    return HttpResponse.json({
      data: rows,
      page: { nextCursor: null, prevCursor: null, hasMore: false },
      meta,
    });
  });
}

describe("getEmojiFrequencies", () => {
  it("sends the groups whose custom emoji may appear", async () => {
    server.use(frequencyRoute());

    const page = await getEmojiFrequencies([10, 11]);

    expect(seen!.searchParams.get("groups")).toBe("10,11");
    expect(page.items.map((i) => i.emoji)).toContain("tak");
  });

  it("omits the parameter entirely when there is no scope yet", async () => {
    server.use(frequencyRoute());

    // The DM picker before its shared groups have resolved: standard only is
    // the right answer, and it is what an ABSENT `groups` asks for.
    const page = await getEmojiFrequencies();

    expect(seen!.searchParams.has("groups")).toBe(false);
    expect(page.items.map((i) => i.emoji)).toEqual(["👍"]);
  });

  it("stays inside the parameter's own length limit", async () => {
    server.use(frequencyRoute());

    // `groups` is `maxLength: 500` in the contract; a DM with a very long
    // shared-group list must not turn the frequent row into a 400.
    await getEmojiFrequencies(Array.from({ length: 400 }, (_, i) => 100000 + i));

    expect((seen!.searchParams.get("groups") ?? "").length).toBeLessThanOrEqual(500);
  });

  it("keeps the page size inside the contract", async () => {
    server.use(frequencyRoute());

    await getEmojiFrequencies([10], 400);

    expect(Number(seen!.searchParams.get("limit"))).toBeLessThanOrEqual(100);
  });
});

describe("getReactors", () => {
  it("keeps its page size inside the contract", async () => {
    server.use(
      http.get("/api/v1/posts/:id/reactions", ({ request }) => {
        seen = new URL(request.url);
        return HttpResponse.json({
          data: [],
          page: { nextCursor: null, prevCursor: null, hasMore: false },
          meta,
        });
      })
    );

    await getReactors(4711, 500);

    expect(Number(seen!.searchParams.get("limit"))).toBeLessThanOrEqual(100);
  });
});
