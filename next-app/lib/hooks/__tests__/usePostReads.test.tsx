import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import {
  markRead,
  newestStamp,
  useUnreadSnapshot,
  __resetPostReads,
} from "../usePostReads";
import { markPostsRead } from "@/lib/api/posts";
import type { PostCard as V1PostCard } from "@theta/api-client";
import { QueryClient } from "@tanstack/react-query";
import { MY_GROUPS_KEY } from "../useMyGroups";

vi.mock("@/lib/api/posts", () => ({
  markPostsRead: vi.fn(() =>
    Promise.resolve({ results: [], okCount: 0, failedCount: 0 }),
  ),
}));

const mockedMark = vi.mocked(markPostsRead);

/**
 * The ledger + debounced queue behind dwell marking, and the frozen snapshot
 * behind the highlights — OSO-622. The wire protocol these pin: `seenAt` is a
 * server-issued instant echoed back verbatim, one batch per flush window, and
 * a stamp already reported is never reported again.
 */

const T1 = "2026-09-01T10:00:00.000Z";
const T2 = "2026-09-01T11:00:00.000Z";
const T3 = "2026-09-01T12:00:00.000Z";
const FLUSH_MS = 2000;

beforeEach(() => {
  vi.useFakeTimers();
  __resetPostReads();
  mockedMark.mockClear();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("markRead", () => {
  it("collects a scroll pass into ONE sorted batch after the flush window", () => {
    markRead(5, T1, true);
    markRead(3, T2, true);
    expect(mockedMark).not.toHaveBeenCalled();

    vi.advanceTimersByTime(FLUSH_MS);
    expect(mockedMark).toHaveBeenCalledTimes(1);
    // Ids sorted: two tabs flushing concurrently touch the same rows in the
    // same order (deadlock hygiene), whatever order the dwells fired in.
    expect(mockedMark).toHaveBeenCalledWith([
      { id: 3, seenAt: T2 },
      { id: 5, seenAt: T1 },
    ]);
  });

  it("reports a stamp once, however many dwells re-fire it", () => {
    markRead(1, T1, true);
    markRead(1, T1, true);
    vi.advanceTimersByTime(FLUSH_MS);
    expect(mockedMark).toHaveBeenCalledTimes(1);
    expect(mockedMark).toHaveBeenCalledWith([{ id: 1, seenAt: T1 }]);

    // Scrolling back over the card after the flush: the ledger remembers.
    markRead(1, T1, true);
    vi.advanceTimersByTime(FLUSH_MS);
    expect(mockedMark).toHaveBeenCalledTimes(1);
  });

  it("reports again when the card rendered something newer", () => {
    markRead(1, T1, true);
    vi.advanceTimersByTime(FLUSH_MS);
    markRead(1, T2, true);
    vi.advanceTimersByTime(FLUSH_MS);

    expect(mockedMark).toHaveBeenCalledTimes(2);
    expect(mockedMark).toHaveBeenLastCalledWith([{ id: 1, seenAt: T2 }]);
  });

  it("treats an OLDER stamp as already covered", () => {
    markRead(1, T2, true);
    vi.advanceTimersByTime(FLUSH_MS);
    // A stale card re-reporting the past must not go out — the server's
    // GREATEST would ignore it anyway, but the request itself is waste.
    markRead(1, T1, true);
    vi.advanceTimersByTime(FLUSH_MS);
    expect(mockedMark).toHaveBeenCalledTimes(1);
  });

  it("reports nothing while logged out", () => {
    // The gate exists so every logged-out pageview is not a 401 per card in
    // Sentry; the server would refuse the write regardless.
    markRead(1, T1, false);
    vi.advanceTimersByTime(FLUSH_MS);
    expect(mockedMark).not.toHaveBeenCalled();
  });

  /**
   * OSO-1049: a seen post leaves its group's count, so the list of groups is
   * re-read after a batch — but only with a count to drop, and at most every
   * 30 s, since a scrolling feed flushes every ~2 s and the list is on every page.
   */
  it("re-reads the list of groups after a batch, only with a count to drop, at most every 30 s", async () => {
    vi.setSystemTime(new Date("2030-01-01T00:00:00Z"));
    const queryClient = new QueryClient();
    const invalidate = vi.spyOn(queryClient, "invalidateQueries");
    const flushed = async (id: number) => {
      const before = mockedMark.mock.results.length;
      markRead(id, T1, true, queryClient);
      vi.advanceTimersByTime(FLUSH_MS);
      expect(mockedMark.mock.results.length).toBe(before + 1);
      await mockedMark.mock.results[before]!.value;
      await Promise.resolve();
    };

    // Nothing unread in the cached list: nothing to re-read.
    queryClient.setQueryData(MY_GROUPS_KEY, [{ id: 1, unreadCount: 0 }]);
    await flushed(1);
    expect(invalidate).not.toHaveBeenCalled();

    queryClient.setQueryData(MY_GROUPS_KEY, [{ id: 1, unreadCount: 2 }]);
    await flushed(2);
    expect(invalidate).toHaveBeenCalledTimes(1);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: MY_GROUPS_KEY });

    // The next batch inside the 30 s leaves the list alone…
    await flushed(3);
    expect(invalidate).toHaveBeenCalledTimes(1);

    // …and the first one after it reads it again.
    vi.advanceTimersByTime(30_000);
    await flushed(4);
    expect(invalidate).toHaveBeenCalledTimes(2);
  });
});

describe("newestStamp", () => {
  it("is the newest instant the card rendered — post or comment", () => {
    const post = {
      createdAt: T1,
      comments: [
        { publishedAt: T2, createdAt: T1 },
        // publishedAt null (a held-back row): its createdAt is what rendered.
        { publishedAt: null, createdAt: T3 },
      ],
    } as unknown as Pick<V1PostCard, "createdAt" | "comments">;

    expect(newestStamp(post)).toBe(T3);
  });

  it("falls back to the post's own instant on a commentless card", () => {
    const post = { createdAt: T1, comments: [] } as unknown as Pick<
      V1PostCard,
      "createdAt" | "comments"
    >;
    expect(newestStamp(post)).toBe(T1);
  });

  it("folds a separately-fetched thread in — the detail page's stamp", () => {
    // The detail payload never embeds comments; the thread the page rendered
    // arrives through useComments and must advance the stamp past the post.
    const post = { createdAt: T1, comments: [] } as unknown as Pick<
      V1PostCard,
      "createdAt" | "comments"
    >;
    const thread = [
      { createdAt: T2, publishedAt: T2 },
      { createdAt: T3, publishedAt: null },
    ];
    expect(newestStamp(post, thread)).toBe(T3);
  });
});

describe("useUnreadSnapshot", () => {
  const author = (id: number) => ({ id, createdAt: "", author: { id } });
  const row = (id: number, createdAt: string, authorId: number | null) => ({
    id,
    createdAt,
    author: authorId == null ? null : author(authorId).author,
  });

  function snapshot(
    post: { viewerLastSeenAt: string | null; unreadCommentCount: number },
    comments: ReturnType<typeof row>[],
    viewerId: number | null = 10,
    baselineReady = true,
  ) {
    return renderHook(
      (props: {
        post: typeof post;
        comments: typeof comments;
        baselineReady: boolean;
      }) =>
        useUnreadSnapshot(
          props.post as Pick<V1PostCard, "viewerLastSeenAt" | "unreadCommentCount">,
          viewerId,
          props.comments,
          props.baselineReady,
        ),
      { initialProps: { post, comments, baselineReady } },
    );
  }

  it("marks foreign comments after the mark as unread — never the viewer's own", () => {
    const { result } = snapshot({ viewerLastSeenAt: T1, unreadCommentCount: 1 }, [
      row(1, T1, 20), // at the mark, not after it
      row(2, T2, 20), // foreign, after: unread
      row(3, T2, 10), // the viewer's own: never new-to-you
      row(4, T2, null), // anonymous FOREIGN comment: counts
    ]);

    expect([...result.current.unreadIds].sort()).toEqual([2, 4]);
    expect(result.current.unreadCount).toBe(2);
  });

  it("treats a null mark as everything-seen", () => {
    const { result } = snapshot({ viewerLastSeenAt: null, unreadCommentCount: 0 }, [
      row(2, T2, 20),
    ]);
    expect(result.current.unreadIds.size).toBe(0);
    expect(result.current.unreadCount).toBe(0);
  });

  it("keeps the mount's baseline when a poll republishes an advanced mark", () => {
    const comments = [row(2, T2, 20)];
    const { result, rerender } = snapshot(
      { viewerLastSeenAt: T1, unreadCommentCount: 1 },
      comments,
    );
    expect(result.current.unreadIds.has(2)).toBe(true);

    // The server mark moved (this viewer dwelled, or read it in another tab)
    // and the next poll republishes the card saying "nothing unread". The
    // frozen baseline must keep the highlight for the rest of the pageview.
    rerender({
      post: { viewerLastSeenAt: T3, unreadCommentCount: 0 },
      comments,
      baselineReady: true,
    });
    expect(result.current.unreadIds.has(2)).toBe(true);
    expect(result.current.unreadCount).toBe(1);
  });

  it("renders quiet off a warm remount's cache, then freezes the first post-mount fetch", () => {
    const comments = [row(2, T2, 20)];
    // The cached card: a `viewerLastSeenAt` from BEFORE the marks the last
    // visit wrote (the mark mutation deliberately invalidates nothing).
    // Freezing it would re-highlight comments the viewer just read.
    const { result, rerender } = snapshot(
      { viewerLastSeenAt: T1, unreadCommentCount: 1 },
      comments,
      10,
      false,
    );
    expect(result.current.unreadIds.size).toBe(0);
    expect(result.current.unreadCount).toBe(0);

    // The first post-mount fetch lands with the advanced mark: THOSE values
    // freeze — the comment read last visit stays quiet.
    rerender({
      post: { viewerLastSeenAt: T3, unreadCommentCount: 0 },
      comments,
      baselineReady: true,
    });
    expect(result.current.unreadIds.size).toBe(0);
    expect(result.current.unreadCount).toBe(0);

    // ...and the freeze is a latch: a later poll republishing an OLDER-looking
    // card (impossible server-side, but the point is one-shot semantics)
    // changes nothing.
    rerender({
      post: { viewerLastSeenAt: T1, unreadCommentCount: 1 },
      comments,
      baselineReady: true,
    });
    expect(result.current.unreadCount).toBe(0);
  });

  it("grows mid-view when a newer foreign comment lands", () => {
    const { result, rerender } = snapshot(
      { viewerLastSeenAt: T1, unreadCommentCount: 1 },
      [row(2, T2, 20)],
    );
    rerender({
      post: { viewerLastSeenAt: T1, unreadCommentCount: 1 },
      comments: [row(2, T2, 20), row(5, T3, 30)],
      baselineReady: true,
    });
    expect([...result.current.unreadIds].sort()).toEqual([2, 5]);
  });

  it("answers the larger of the wire's whole-thread count and the visible set", () => {
    // The preview is bounded at ten rows; the thread can hold twelve unread.
    const { result } = snapshot({ viewerLastSeenAt: T1, unreadCommentCount: 12 }, [
      row(2, T2, 20),
    ]);
    expect(result.current.unreadCount).toBe(12);
  });
});
