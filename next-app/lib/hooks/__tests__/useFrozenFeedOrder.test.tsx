import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { renderHook, act } from "@testing-library/react";
import type { FeedEntry } from "@theta/api-client";
import { useFrozenFeedOrder } from "../useFrozenFeedOrder";

/**
 * The feed-freeze policy, stated as tests (OSO-622, arbitration A6): the order
 * a visit was handed is the order it keeps — polls refresh content in place,
 * genuinely new posts wait behind the pill, bumped-in old posts wait for the
 * next visit, displaced cards outlive the page window, deleted cards do not.
 * See `lib/hooks/useFrozenFeedOrder.ts` for why each rule is the rule.
 */

/** The instant the first post-mount fetch lands = the freeze instant. The
 *  clock is faked to T0 below, because the hook floors the freeze instant
 *  with `Date.now()`. */
const T0 = Date.parse("2026-09-08T12:00:00.000Z");
const at = (offsetMs: number) => new Date(T0 + offsetMs).toISOString();

/** Minimal FeedEntry stub — the hook only reads sortedAt, post.id and
 *  post.createdAt (A6: classification is by TRUE creation instant). */
const entry = (id: number, createdAt: string, sortedAt = createdAt): FeedEntry =>
  ({ sortedAt, post: { id, createdAt } }) as unknown as FeedEntry;

// A feed frozen at T0 with two posts older than the freeze instant.
const A = entry(1, at(-30_000));
const B = entry(2, at(-60_000));
const C = entry(3, at(-90_000));

/** Mount on cached data (`fresh: false`), then deliver the first post-mount
 *  fetch (`fresh: true` — react-query's `isFetchedAfterMount` flipping) so
 *  the hook freezes `live` with freeze instant T0. */
function mountFrozen(live: FeedEntry[] = [A, B]) {
  const hook = renderHook(
    ({ live, fresh }: { live: FeedEntry[]; fresh: boolean }) =>
      useFrozenFeedOrder(live, fresh),
    { initialProps: { live, fresh: false } }
  );
  hook.rerender({ live, fresh: true });
  return hook;
}

const ids = (entries: FeedEntry[]) => entries.map((e) => e.post.id);

beforeEach(() => {
  // The freeze instant reads Date.now(); pin it so `at(...)` offsets classify
  // deterministically against it.
  vi.useFakeTimers({ now: T0 });
  // jsdom's scrollTo is "not implemented"; reveal() calls it.
  vi.spyOn(window, "scrollTo").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("useFrozenFeedOrder", () => {
  it("renders cached data live and unfrozen, then freezes on the first post-mount fetch", () => {
    // fetchedAfterMount false = react-query serving the previous visit's
    // cache; freezing that would pin a stale order and raise a phantom pill.
    const { result, rerender } = renderHook(
      ({ live, fresh }: { live: FeedEntry[]; fresh: boolean }) =>
        useFrozenFeedOrder(live, fresh),
      { initialProps: { live: [A, B], fresh: false } }
    );
    expect(ids(result.current.entries)).toEqual([1, 2]);

    // Still cached: a reorder passes straight through — no freeze yet.
    rerender({ live: [B, A], fresh: false });
    expect(ids(result.current.entries)).toEqual([2, 1]);

    // The first fetch that completed after mount freezes what it delivered.
    rerender({ live: [B, A], fresh: true });
    rerender({ live: [A, B], fresh: true });
    expect(ids(result.current.entries)).toEqual([2, 1]);
  });

  it("renders a reordered live array in snapshot order, with the LIVE entries", () => {
    const { result, rerender } = mountFrozen([A, B]);

    // The self-bump: B gets participated-in and jumps to the top server-side.
    // Its card must stay put but carry the fresh payload.
    const bumpedB = entry(2, at(-60_000), at(5_000));
    rerender({ live: [bumpedB, A], fresh: true });

    expect(ids(result.current.entries)).toEqual([1, 2]);
    // Object identity matters: unchanged A passes through by reference (seed
    // memos downstream key on it), and B is the NEW object, not a stale copy.
    expect(result.current.entries[0]).toBe(A);
    expect(result.current.entries[1]).toBe(bumpedB);
  });

  it("holds a genuinely new post behind the pill instead of rendering it", () => {
    const { result, rerender } = mountFrozen([A, B]);

    const fresh = entry(4, at(5_000)); // created AFTER the freeze instant
    rerender({ live: [fresh, A, B], fresh: true });

    expect(ids(result.current.entries)).toEqual([1, 2]);
    expect(result.current.pendingCount).toBe(1);
  });

  it("reveal() adopts the live order, zeroes the pill and scrolls to top", () => {
    const { result, rerender } = mountFrozen([A, B]);
    const fresh = entry(4, at(5_000));
    rerender({ live: [fresh, A, B], fresh: true });
    expect(result.current.pendingCount).toBe(1);

    act(() => result.current.reveal());

    expect(ids(result.current.entries)).toEqual([4, 1, 2]);
    expect(result.current.pendingCount).toBe(0);
    expect(window.scrollTo).toHaveBeenCalledWith({ top: 0, behavior: "smooth" });
  });

  it("drops a snapshot id missing from live when nothing new arrived (hide/delete)", () => {
    const { result, rerender } = mountFrozen([A, B, C]);

    // Pure removal: B was deleted or moderator-hidden — it must leave the
    // screen on this tick, not linger from the cache (§1.10).
    rerender({ live: [A, C], fresh: true });

    expect(ids(result.current.entries)).toEqual([1, 3]);
  });

  it("keeps a displaced snapshot id, served from the last-known cache", () => {
    const { result, rerender } = mountFrozen([A, B, C]);

    // A new arrival pushed C past page 1's window: C vanished from live but
    // was not deleted — dropping it mid-read is the yank in another costume.
    const fresh = entry(4, at(5_000));
    rerender({ live: [fresh, A, B], fresh: true });

    expect(ids(result.current.entries)).toEqual([1, 2, 3]);
    expect(result.current.entries[2]).toBe(C); // the cached object
    expect(result.current.pendingCount).toBe(1);
  });

  it("appends trailing ids (pagination) below and never counts them as pending", () => {
    const { result, rerender } = mountFrozen([A, B]);

    // Ids past the LAST snapshot member are an older page the reader fetched.
    const older1 = entry(5, at(-120_000));
    const older2 = entry(6, at(-150_000));
    rerender({ live: [A, B, older1, older2], fresh: true });

    expect(ids(result.current.entries)).toEqual([1, 2, 5, 6]);
    expect(result.current.pendingCount).toBe(0);
  });

  it("keeps every frozen card when the live list shares no id with the snapshot", () => {
    // Overnight tab: 20+ arrivals pushed the WHOLE snapshot past page 1, so
    // snapshot ∩ live = ∅. Without the lastKnownIdx guard every live id would
    // classify as pagination-trailing (rendered, never pilled) and every
    // frozen card would drop as "deleted" — a full silent reorder, the exact
    // yank-plus-vanish the freeze exists to prevent.
    const { result, rerender } = mountFrozen([A, B]);

    const arrived = entry(4, at(5_000)); // created after the freeze → pill
    const bumpedOld = entry(5, at(-120_000), at(6_000)); // old → next visit
    rerender({ live: [arrived, bumpedOld], fresh: true });

    expect(ids(result.current.entries)).toEqual([1, 2]);
    expect(result.current.entries[0]).toBe(A); // served from the cache
    expect(result.current.entries[1]).toBe(B);
    expect(result.current.pendingCount).toBe(1);
  });

  it("auto-adopts posts arriving into an empty frozen feed instead of pilling", () => {
    const { result, rerender } = renderHook(
      ({ live, fresh }: { live: FeedEntry[]; fresh: boolean }) =>
        useFrozenFeedOrder(live, fresh),
      // fresh false = still loading; the first fetch freezes the empty feed.
      { initialProps: { live: [] as FeedEntry[], fresh: false } }
    );
    rerender({ live: [], fresh: true });
    expect(result.current.entries).toEqual([]);

    const fresh = entry(4, at(5_000));
    rerender({ live: [fresh], fresh: true });

    expect(ids(result.current.entries)).toEqual([4]);
    expect(result.current.pendingCount).toBe(0);
  });

  it("dedupes an id that crossed a page boundary — first occurrence wins (A6)", () => {
    const { result, rerender } = mountFrozen([A, B]);

    // Between page refetches a post can slide across the cursor and appear on
    // two pages at once; duplicate React keys otherwise.
    const staleDupB = entry(2, at(-60_000), at(-61_000));
    const older = entry(5, at(-120_000));
    rerender({ live: [A, B, staleDupB, older], fresh: true });

    expect(ids(result.current.entries)).toEqual([1, 2, 5]);
    expect(result.current.entries[1]).toBe(B); // first occurrence, not the dup
  });

  it("neither renders nor pills an old post bumped into page 1 (A6)", () => {
    const { result, rerender } = mountFrozen([A, B]);

    // createdAt predates the freeze — sortedAt (bumpedAt) put it on top, but
    // there is nothing new to read: it appears on the next visit instead.
    const bumpedOld = entry(7, at(-500_000), at(5_000));
    rerender({ live: [bumpedOld, A], fresh: true });

    expect(result.current.pendingCount).toBe(0);
    // ...and B, displaced past the window by the bumped-in post, is still a
    // displacement (kept from cache), not a deletion.
    expect(ids(result.current.entries)).toEqual([1, 2]);
    expect(result.current.entries[1]).toBe(B);
  });

  it("takes the new order when the sort changes, and freezes that one", () => {
    const { result, rerender } = renderHook(
      ({ live, order }: { live: FeedEntry[]; order: string }) => useFrozenFeedOrder(live, true, order),
      { initialProps: { live: [A, B, C], order: "newest" } }
    );
    // Frozen: the same sort's reorder holds.
    rerender({ live: [C, B, A], order: "newest" });
    expect(ids(result.current.entries)).toEqual([1, 2, 3]);

    // Another sort: its order, nothing held behind the pill.
    rerender({ live: [C, A, B], order: "recent_comments" });
    expect(ids(result.current.entries)).toEqual([3, 1, 2]);
    expect(result.current.pendingCount).toBe(0);

    // And frozen again from there.
    rerender({ live: [B, C, A], order: "recent_comments" });
    expect(ids(result.current.entries)).toEqual([3, 1, 2]);
  });
});
