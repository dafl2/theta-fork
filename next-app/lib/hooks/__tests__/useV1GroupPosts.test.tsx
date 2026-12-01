import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import type { Page, PostCard } from "@theta/api-client";
import { useV1GroupPosts } from "../useGroupPage";
import { thetaApi } from "@/lib/api/theta";

vi.mock("@/lib/api/theta", () => ({
  thetaApi: { groupPosts: vi.fn() },
}));
const mockedGroupPosts = vi.mocked(thetaApi.groupPosts);

/**
 * THE SEED, AND THE ONE WAY IT COULD GO WRONG.
 *
 * `app/grupper/[slug]/(diskussion)/page.tsx` reads the first page on the server so the cards
 * are in the HTML. The hazard is not the seeding — it is that this hook is
 * KEYED BY SORT while the sort lives in `GroupFeedClient`'s state. A page read
 * as "newest" and handed to the hook after the reader picks "recent_comments" would be
 * the wrong list under the right cache key: no error, no failed request, just
 * the wrong posts on screen for whoever touched the control.
 *
 * The guard lives at the call site (`sort === DEFAULT_GROUP_FEED_SORT`), so
 * what is pinned here is the hook's half of the contract: a seed it is given is
 * used verbatim on the first render, and a seed it is NOT given leaves it
 * fetching.
 */
function makeWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  };
}

const seededPage = {
  items: [{ id: 1, excerpt: "Serveret fra serveren" }],
  nextCursor: "c2",
  prevCursor: null,
  hasMore: true,
} as unknown as Page<PostCard>;

beforeEach(() => {
  mockedGroupPosts.mockReset();
  mockedGroupPosts.mockResolvedValue({
    unchanged: false,
    data: { items: [], nextCursor: null, prevCursor: null, hasMore: false },
    state: "s",
  } as never);
});

describe("useV1GroupPosts", () => {
  it("has the seeded first page on the very first render", () => {
    const { result } = renderHook(
      () => useV1GroupPosts("min-gruppe", "newest", { seed: seededPage }),
      { wrapper: makeWrapper() },
    );

    // Not `waitFor` — the assertion IS that no wait is needed, because a page
    // that only arrives on the second commit is a skeleton in the HTML.
    expect(result.current.isLoading).toBe(false);
    expect(result.current.data?.pages).toEqual([seededPage]);
  });

  /**
   * The seed is one page reached with no cursor, so its page param has to be
   * `initialPageParam` — `null`. Anything else and `fetchNextPage` computes the
   * second page from a position the reader never occupied.
   */
  it("seeds the first page under the cursor that means 'first page'", () => {
    const { result } = renderHook(
      () => useV1GroupPosts("min-gruppe", "newest", { seed: seededPage }),
      { wrapper: makeWrapper() },
    );

    expect(result.current.data?.pageParams).toEqual([null]);
    // And the next cursor still comes off the seeded page, so infinite scroll
    // continues from it rather than starting over.
    expect(result.current.hasNextPage).toBe(true);
  });

  it("waits on the network when there is no seed", () => {
    const { result } = renderHook(
      () => useV1GroupPosts("min-gruppe", "newest", {}),
      { wrapper: makeWrapper() },
    );

    expect(result.current.data).toBeUndefined();
    expect(result.current.isLoading).toBe(true);
  });

  it("ignores a null seed, which is what a refused or failed server read gives", () => {
    const { result } = renderHook(
      () => useV1GroupPosts("min-gruppe", "newest", { seed: null }),
      { wrapper: makeWrapper() },
    );

    expect(result.current.data).toBeUndefined();
    expect(result.current.isLoading).toBe(true);
  });
});

/**
 * THE CADENCE IS THE SERVER'S (D12). This hook returned a compiled-in 1 s
 * whatever `meta.pollAfterMs` said, so the operator's floor
 * (THETA_POLL_AFTER_FLOOR_MS) could not slow the busiest screen in the app.
 * What is pinned: the interval the observer schedules IS the last answer's.
 */
describe("useV1GroupPosts' poll cadence", () => {
  function setup() {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
    const interval = () => {
      const query = queryClient.getQueryCache().find({ queryKey: ["v1", "group-posts", "g", "newest"] });
      const option = query?.observers[0]?.options.refetchInterval;
      return typeof option === "function" ? option(query as never) : option;
    };
    return { wrapper, interval };
  }

  it("waits as long as the server last asked", async () => {
    mockedGroupPosts.mockResolvedValue({
      unchanged: false,
      data: { items: [], nextCursor: null, prevCursor: null, hasMore: false },
      state: "s",
      pollAfterMs: 7_000,
    } as never);
    const { wrapper, interval } = setup();
    const { result } = renderHook(() => useV1GroupPosts("g", "newest"), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(interval()).toBe(7_000);
  });

  it("falls back to 1 s when the server names no cadence", async () => {
    mockedGroupPosts.mockResolvedValue({
      unchanged: false,
      data: { items: [], nextCursor: null, prevCursor: null, hasMore: false },
      state: "s",
      pollAfterMs: null,
    } as never);
    const { wrapper, interval } = setup();
    const { result } = renderHook(() => useV1GroupPosts("g", "newest"), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(interval()).toBe(1_000);
  });
});
