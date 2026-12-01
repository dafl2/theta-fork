import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import type { Post } from "@theta/api-client";
import { useFeedItem } from "../useFeedItem";
import { getPost } from "@/lib/api/posts";

vi.mock("@/lib/api/posts", () => ({ getPost: vi.fn() }));
const mockedGetPost = vi.mocked(getPost);

/**
 * THE SEED IS ABOUT THE FIRST RENDER, AND ONLY THE FIRST RENDER.
 *
 * `app/grupper/[slug]/opslag/[id]/page.tsx` reads the post on the server and
 * passes it in, so the card is in the HTML rather than the skeleton. What that
 * buys is a PAINT, not a saved request — `livePollOptions()` sets
 * `staleTime: 0`, deliberately and for reasons `useLivePolling.ts` states, so
 * the browser re-reads on mount regardless. These two tests pin both halves,
 * because the tempting "improvement" is to raise the staleTime so the seeded
 * read is skipped, and that would break every live view in the app.
 */
/**
 * The client is built OUTSIDE the wrapper, per render, not inside its body — a
 * client minted during render is a new cache on every re-render, so a
 * `rerender()` or a StrictMode double-render would quietly throw the seeded
 * entry away and let "the seed is on the first render" pass against an empty
 * cache. `app/grupper/__tests__/GroupLayout.test.tsx` does the same.
 */
function makeWrapper() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  };
}

const seeded = { id: 7, excerpt: "Serveret fra serveren" } as unknown as Post;

beforeEach(() => {
  mockedGetPost.mockReset();
  mockedGetPost.mockResolvedValue({ unchanged: false, data: null, state: "s" } as never);
});

describe("useFeedItem", () => {
  it("has the seeded post on the very first render, with nothing pending", () => {
    const { result } = renderHook(() => useFeedItem(7, seeded), { wrapper: makeWrapper() });

    // Not `waitFor` — the assertion IS that no wait is needed. A seeded post
    // that only arrives on the second commit is a skeleton in the HTML.
    expect(result.current.data).toBe(seeded);
    expect(result.current.isLoading).toBe(false);
  });

  it("still re-reads on mount, because the post is a live view", async () => {
    renderHook(() => useFeedItem(7, seeded), { wrapper: makeWrapper() });

    await vi.waitFor(() => expect(mockedGetPost).toHaveBeenCalled());
    // And with no `ifChanged` token: the server read's own token is not
    // threaded into the seed, so the first browser read is a full document.
    expect(mockedGetPost).toHaveBeenCalledWith(7, { ifChanged: undefined });
  });

  it("waits on the network when there is no seed", () => {
    const { result } = renderHook(() => useFeedItem(7), { wrapper: makeWrapper() });

    expect(result.current.data).toBeUndefined();
    expect(result.current.isLoading).toBe(true);
  });
});

/** The post page polls at the server's cadence (D12), unchanged ticks included. */
describe("useFeedItem's poll cadence", () => {
  it("waits as long as the last answer asked, full or unchanged", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
    const interval = () => {
      const query = queryClient.getQueryCache().find({ queryKey: ["v1", "post", 7] });
      const option = query?.observers[0]?.options.refetchInterval;
      return typeof option === "function" ? option(query as never) : option;
    };
    mockedGetPost.mockResolvedValueOnce({ unchanged: false, data: seeded, state: "s", pollAfterMs: 1_000 } as never);
    mockedGetPost.mockResolvedValue({ unchanged: true, state: "s", pollAfterMs: 7_000 } as never);

    const { result } = renderHook(() => useFeedItem(7), { wrapper });
    await vi.waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(interval()).toBe(1_000);

    await act(() => result.current.refetch());
    expect(interval()).toBe(7_000);
    expect(result.current.data).toBe(seeded);
  });
});
