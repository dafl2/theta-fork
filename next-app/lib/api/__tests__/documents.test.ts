// @vitest-environment jsdom
import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { getDocuments } from "../documents";

/**
 * `GET /groups/{ref}/documents` takes `?q=` — "`?q=` matches the title", max
 * 200 characters. The client documented the opposite ("There is no `search`
 * parameter") and the shelf filtered one page of 100 in the browser, so in a
 * group with 340 documents the 2019 vedtægter — document 260 — was
 * unreachable by search AND by scrolling, under a footer saying "340
 * dokumenter".
 */

const server = setupServer();
const meta = { requestId: "req_test" };

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

let seen: URL | null = null;

const route = http.get("/api/v1/groups/:ref/documents", ({ request }) => {
  seen = new URL(request.url);
  return HttpResponse.json({
    data: [],
    page: { nextCursor: null, prevCursor: null, hasMore: false },
    meta,
  });
});

describe("getDocuments", () => {
  it("asks the server to search, instead of filtering a page locally", async () => {
    server.use(route);
    await getDocuments(12, { q: "vedtægter" });
    expect(seen!.searchParams.get("q")).toBe("vedtægter");
  });

  it("sends no `q` for an empty or whitespace-only search", async () => {
    server.use(route);
    // `q` is `minLength: 1`: an empty string is a 400, not "everything".
    await getDocuments(12, { q: "   " });
    expect(seen!.searchParams.has("q")).toBe(false);
  });

  it("keeps `q` and `limit` inside what the route accepts", async () => {
    server.use(route);
    await getDocuments(12, { q: "x".repeat(400), limit: 500 });
    expect((seen!.searchParams.get("q") ?? "").length).toBe(200);
    expect(Number(seen!.searchParams.get("limit"))).toBeLessThanOrEqual(100);
  });

  it("passes the cursor through so the shelf can be walked", async () => {
    server.use(route);
    await getDocuments(12, { cursor: "abc" });
    expect(seen!.searchParams.get("cursor")).toBe("abc");
  });
});
