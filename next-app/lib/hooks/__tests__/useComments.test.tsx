import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useComments } from "../useComments";

/**
 * THE COMMENT THREAD, AGAINST A HANDLER THAT ENFORCES THE CONTRACT
 *
 * `lib/api/__tests__/posts.test.ts` calls `getComments(42, {depth:"all"})`
 * DIRECTLY and its msw handler echoes any query string back, so the shipped
 * `limit: 200` was invisible to the suite while every real request 400ed:
 * `paginationFields` is `z.coerce.number().int().min(1).max(100)` inside a
 * `z.strictObject`, and the page rendered an EMPTY thread under a card saying
 * "14 kommentarer" while the 1 Hz poll re-issued the same 400 once a second.
 *
 * So the handler here VALIDATES `limit` the way Fastify's Zod validator does
 * and answers `toProblem`'s 400 `badRequest` when it is out of range. A hook
 * that asks for more than the contract allows fails this file, whatever the
 * number happens to be.
 *
 * The second half is the truncation the corrected limit exposes: a 140-comment
 * thread is two pages, and one page with `hasMore` thrown away is a thread
 * that renders 100 comments under a card that says 140, with no control to
 * fetch the rest. The thread read walks the cursor.
 */

const server = setupServer();
const meta = { requestId: "req_test" };

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

function wrapper() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchInterval: false } },
  });
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  };
}

function comment(id: number) {
  return { id, depth: 0, parentId: null, bodyHtml: `<p>#${id}</p>` };
}

/** A row in the shape a FEED entry embeds: a `parentId`, and no depth. */
function preview(id: number, parentId: number | null = null) {
  return { id, parentId, bodyHtml: `<p>#${id}</p>` } as never;
}

/** The requests every case in this file saw, so a limit can be asserted on. */
let seen: URL[] = [];
afterEach(() => {
  seen = [];
});

/**
 * A comments route that behaves like the real one: `min(1).max(100)` on
 * `limit`, and a cursor page over a fixed body of comments.
 */
function commentsRoute(total: number) {
  return http.get("/api/v1/posts/:id/comments", ({ request }) => {
    const url = new URL(request.url);
    seen.push(url);

    const raw = url.searchParams.get("limit");
    const limit = raw === null ? 20 : Number(raw);
    if (raw !== null && (!Number.isInteger(limit) || limit < 1 || limit > 100)) {
      return HttpResponse.json(
        {
          error: {
            code: "badRequest",
            message: "limit: Number must be less than or equal to 100",
            fields: [{ field: "limit", message: "too_big" }],
          },
          meta,
        },
        { status: 400 }
      );
    }

    const offset = Number(url.searchParams.get("cursor") ?? "0");
    const slice = Array.from({ length: total }, (_, i) => comment(i + 1)).slice(
      offset,
      offset + limit
    );
    const nextOffset = offset + slice.length;
    const hasMore = nextOffset < total;
    return HttpResponse.json({
      data: slice,
      page: { nextCursor: hasMore ? String(nextOffset) : null, prevCursor: null, hasMore },
      meta,
    });
  });
}

describe("useComments", () => {
  it("never asks for more than the contract's maximum page size", async () => {
    server.use(commentsRoute(14));

    const { result } = renderHook(() => useComments(8123), { wrapper: wrapper() });

    await waitFor(() => expect(result.current.data).toHaveLength(14));
    expect(result.current.isError).toBe(false);
    for (const url of seen) {
      expect(Number(url.searchParams.get("limit"))).toBeLessThanOrEqual(100);
    }
  });

  it("reads the WHOLE thread, not the first page of it", async () => {
    server.use(commentsRoute(140));

    const { result } = renderHook(() => useComments(8123), { wrapper: wrapper() });

    // 140 comments is two pages at the contract maximum. A card that says
    // "140 kommentarer" must not sit above 100 of them with no way to the rest.
    await waitFor(() => expect(result.current.data).toHaveLength(140));
    expect(result.current.data?.[139]?.id).toBe(140);
    expect(seen.length).toBeGreaterThan(1);
  });

  it("asks depth-first for the whole thread", async () => {
    server.use(commentsRoute(3));

    const { result } = renderHook(() => useComments(8123), { wrapper: wrapper() });

    await waitFor(() => expect(result.current.data).toHaveLength(3));
    expect(seen[0]?.searchParams.get("depth")).toBe("all");
  });
});

describe("a seeded thread", () => {
  it("renders the feed's own comments without a request", async () => {
    server.use(commentsRoute(3));

    const { result } = renderHook(
      () => useComments(8123, { seed: [preview(11), preview(12)], live: false }),
      { wrapper: wrapper() }
    );

    // The whole point of the seed: twenty cards on a feed page cost nothing.
    await waitFor(() => expect(result.current.data).toHaveLength(2));
    expect(seen).toHaveLength(0);
  });

  it("derives every depth from the preview's own parents", async () => {
    const { result } = renderHook(
      () =>
        useComments(8123, {
          seed: [preview(11), preview(12, 11), preview(13, 12)],
          live: false,
        }),
      { wrapper: wrapper() }
    );

    await waitFor(() => expect(result.current.data).toHaveLength(3));
    expect(result.current.data?.map((c) => [c.parentId, c.depth])).toEqual([
      [null, 0],
      [11, 1],
      [12, 2],
    ]);
  });
});

/**
 * `live: "once"` — OSO-646's correction for the rare case a smart-but-bounded
 * feed preview still undercounts unread comments (`PostCard`'s
 * `unreadOverflow`). Distinct from BOTH neighbours: unlike a seeded, `live:
 * false` thread it has to actually go get the rows the seed is missing;
 * unlike `live: true` it must not turn into a standing poll for a card
 * nobody has actually engaged with — see `ONCE` vs `livePollOptions()` in
 * the hook itself for the option that draws that line.
 */
describe("a one-shot ('once') thread", () => {
  // The seed is a genuine SUBSET of the full thread (same ids), matching
  // real usage — `post.comments` and a full read come off the same rows,
  // never disjoint id ranges the way an unrelated fixture would.
  const partialSeed = [preview(1), preview(2)];

  it("fetches instead of trusting the seed forever, the way live: false would", async () => {
    server.use(commentsRoute(3));

    const { result } = renderHook(
      () => useComments(8123, { seed: partialSeed, live: "once" }),
      { wrapper: wrapper() }
    );

    // The seed alone would stop at 2; the correction fetch has to reach 3.
    await waitFor(() => expect(result.current.data).toHaveLength(3));
    expect(seen.length).toBeGreaterThan(0);
  });

  it("shows the seed instantly while the correction is still in flight", async () => {
    server.use(commentsRoute(3));

    const { result } = renderHook(
      () => useComments(8123, { seed: partialSeed, live: "once" }),
      { wrapper: wrapper() }
    );

    // Before the fetch above has resolved, the seed is already on screen —
    // same as any other seeded card, not a blank loading state.
    expect(result.current.data).toHaveLength(2);
  });

  /**
   * THE PROPERTY THAT MAKES "ONCE" ACTUALLY MEAN ONCE.
   *
   * `PostCard`'s `unreadOverflow` (the trigger for `live: "once"`) is
   * recomputed from static props every render, so it stays `true` across
   * every re-render a feed's own poll causes — the same shape of "still true
   * forever" that made `live: true` on every card the earlier incident. If
   * re-rendering with the same `live: "once"` re-fetched, this would be that
   * incident again, just gated on unread overflow instead of thread length.
   * It does not: a re-render is not a query-observer remount, so nothing
   * re-checks the `staleTime: 0` that made the FIRST fetch happen.
   */
  it("stays settled after the correction lands, even across many re-renders", async () => {
    server.use(commentsRoute(3));

    const { result, rerender } = renderHook(
      () => useComments(8123, { seed: partialSeed, live: "once" }),
      { wrapper: wrapper() }
    );
    await waitFor(() => expect(result.current.data).toHaveLength(3));
    expect(seen).toHaveLength(1);

    // A feed's poll re-renders every mounted card without remounting it.
    for (let i = 0; i < 10; i++) rerender();
    await new Promise((r) => setTimeout(r, 50));
    expect(seen).toHaveLength(1);
  });
});

/**
 * The open thread polls at the server's cadence (D12). `getAllComments` threw
 * the first page's `pollAfterMs` away on a full read, so the thread sat on 1 s
 * whatever the server advertised.
 */
describe("the thread's poll cadence", () => {
  it("waits as long as the server last asked", async () => {
    server.use(
      http.get("/api/v1/posts/:id/comments", () =>
        HttpResponse.json({
          data: [comment(1)],
          page: { nextCursor: null, prevCursor: null, hasMore: false },
          meta: { ...meta, state: "s", pollAfterMs: 7_000 },
        }),
      ),
    );
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const Wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );

    const { result } = renderHook(() => useComments(8124), { wrapper: Wrapper });
    await waitFor(() => expect(result.current.data).toHaveLength(1));

    const query = queryClient.getQueryCache().find({ queryKey: ["v1", "comments", 8124] });
    const option = query?.observers[0]?.options.refetchInterval;
    expect(typeof option === "function" ? option(query as never) : option).toBe(7_000);
  });
});
