import { describe, it, expect, beforeEach, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider, type InfiniteData } from "@tanstack/react-query";
import type { Page, PostCard } from "@theta/api-client";
import { spliceHead, useLiveHead } from "../useLiveHead";

const groupPosts = vi.fn();
vi.mock("@/lib/api/theta", () => ({ thetaApi: { groupPosts: (...a: unknown[]) => groupPosts(...a) } }));

const post = (id: number, extra: Partial<PostCard> = {}) =>
  ({ id, isPinned: false, reactionCount: 0, ...extra }) as unknown as PostCard;
const page = (items: PostCard[], hasMore = true) =>
  ({ items, hasMore, nextCursor: hasMore ? "c" : null, prevCursor: null }) as Page<PostCard>;
const ids = (data: InfiniteData<Page<PostCard>, string | null>) => data.pages.map((p) => p.items.map((i) => i.id));

beforeEach(() => groupPosts.mockReset());

describe("spliceHead", () => {
  const loaded = { pages: [page([post(5), post(4)]), page([post(3), post(2)])], pageParams: [null, "c"] };

  it("puts new posts on the first page and refreshes the loaded ones", () => {
    const next = spliceHead(loaded, page([post(7), post(6), post(5, { reactionCount: 2 } as Partial<PostCard>)]));
    expect(ids(next)).toEqual([[7, 6, 5, 4], [3, 2]]);
    expect(next.pages[0].items[2]).toMatchObject({ reactionCount: 2 });
    expect(next.pageParams).toEqual([null, "c"]);
  });

  it("drops back to the head alone when posts may be missing between it and the loaded pages", () => {
    const next = spliceHead(loaded, page([post(9), post(8)]));
    expect(ids(next)).toEqual([[9, 8]]);
    expect(next.pageParams).toEqual([null]);
  });

  it("does not take a loaded PINNED post in the head as proof that nothing is missing", () => {
    const next = spliceHead(loaded, page([post(3, { isPinned: true }), post(9), post(8)]));
    expect(ids(next)).toEqual([[3, 9, 8]]);
  });

  it("returns the loaded pages themselves when the head changes nothing", () => {
    const head = page([post(5), post(4)]);
    const once = spliceHead(loaded, head);
    expect(spliceHead(once, head)).toBe(once);
  });

  it("with refresh off, restores missing posts but keeps the loaded copies", () => {
    const next = spliceHead(loaded, page([post(6), post(5, { reactionCount: 2 } as Partial<PostCard>)]), { refresh: false });
    expect(ids(next)).toEqual([[6, 5, 4], [3, 2]]);
    expect(next.pages[0].items[1]).toBe(loaded.pages[0].items[0]);
  });
});

describe("useLiveHead", () => {
  const key = ["v1", "group-posts", "haven", "newest"];
  const wrap = (client: QueryClient) =>
    function Wrapper({ children }: { children: React.ReactNode }) {
      return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    };

  it("with older pages loaded, a new post still reaches the stream", async () => {
    const client = new QueryClient();
    client.setQueryData(key, { pages: [page([post(5), post(4)]), page([post(3)])], pageParams: [null, "c"] });
    groupPosts.mockResolvedValue({ unchanged: false, state: "s1", data: page([post(6), post(5), post(4)]) });
    renderHook(() => useLiveHead("haven", 2), { wrapper: wrap(client) });
    await waitFor(() => expect(ids(client.getQueryData(key)!)).toEqual([[6, 5, 4], [3]]));
    expect(groupPosts).toHaveBeenCalledWith("haven", { sort: "newest" });
  });

  it("puts a new post back if a page load overwrote the splice, even when the head is unchanged", async () => {
    const client = new QueryClient();
    const before = { pages: [page([post(5), post(4)]), page([post(3)])], pageParams: [null, "c"] };
    client.setQueryData(key, before);
    groupPosts.mockResolvedValue({ unchanged: false, state: "s1", data: page([post(6), post(5), post(4)]) });
    renderHook(() => useLiveHead("haven", 2), { wrapper: wrap(client) });
    await waitFor(() => expect(ids(client.getQueryData(key)!)[0]).toEqual([6, 5, 4]));
    // A `fetchNextPage` in flight during the splice writes back the pages it started from.
    client.setQueryData(key, { pages: [...before.pages, page([post(2)], false)], pageParams: [null, "c", "d"] });
    groupPosts.mockResolvedValue({ unchanged: true });
    await client.refetchQueries({ queryKey: ["channel-head", "haven"] });
    expect(groupPosts).toHaveBeenLastCalledWith("haven", { sort: "newest", ifChanged: "s1" });
    expect(ids(client.getQueryData(key)!)).toEqual([[6, 5, 4], [3], [2]]);
  });

  it("leaves one loaded page to the feed's own poll", async () => {
    const client = new QueryClient();
    renderHook(() => useLiveHead("haven", 1), { wrapper: wrap(client) });
    await new Promise((r) => setTimeout(r, 20));
    expect(groupPosts).not.toHaveBeenCalled();
  });
});
