// @vitest-environment jsdom
import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { getBroadcasts } from "../broadcasts";

/**
 * The history's cursor handling (OSO-435): the first page sends no `cursor`,
 * a following page sends exactly the one the previous page named, and the
 * envelope's `page` block comes back as a `Page<T>` the list can walk.
 */

const server = setupServer();
const meta = { requestId: "req_test" };

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

function capture() {
  const seen: URLSearchParams[] = [];
  server.use(
    http.get("/api/v1/groups/:ref/broadcasts", ({ request }) => {
      const params = new URL(request.url).searchParams;
      seen.push(params);
      const second = params.get("cursor") === "c1";
      return HttpResponse.json({
        data: [{ id: second ? 2 : 1 }],
        page: { nextCursor: second ? null : "c1", prevCursor: null, hasMore: !second },
        meta,
      });
    }),
  );
  return seen;
}

describe("getBroadcasts", () => {
  it("omits the cursor on the first page and sends the named one after", async () => {
    const seen = capture();

    const first = await getBroadcasts("alfa");
    const second = await getBroadcasts("alfa", { cursor: first.nextCursor });

    expect(seen[0].has("cursor")).toBe(false);
    expect(seen[1].get("cursor")).toBe("c1");
    expect(first.hasMore).toBe(true);
    expect(first.items.map((b) => b.id)).toEqual([1]);
    expect(second.hasMore).toBe(false);
    expect(second.nextCursor).toBeNull();
    expect(second.items.map((b) => b.id)).toEqual([2]);
  });

  it("treats a null cursor like an absent one", async () => {
    const seen = capture();
    await getBroadcasts(5, { cursor: null });
    expect(seen[0].has("cursor")).toBe(false);
  });
});
