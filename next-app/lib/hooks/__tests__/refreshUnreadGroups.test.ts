import { afterEach, describe, expect, it, vi } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import { refreshUnreadGroups } from "../useMyGroups";
import { FOLLOWED_GROUPS_KEY, MY_GROUPS_KEY } from "../myGroupsKey";

/**
 * A post read in the feed leaves its group's count (OSO-1049): the lists that
 * show a count are read again. OSO-1524 (review round 2): Følger's too.
 */
afterEach(() => vi.useRealTimers());

describe("refreshUnreadGroups", () => {
  it("re-reads Følger when only a followed group shows a count, and not Mine grupper", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-23T10:00:00Z"));
    const qc = new QueryClient();
    qc.setQueryData(MY_GROUPS_KEY, [{ id: 1, unreadCount: 0 }]);
    qc.setQueryData(FOLLOWED_GROUPS_KEY, [{ id: 2, unreadCount: 3 }]);
    const invalidate = vi.spyOn(qc, "invalidateQueries");
    refreshUnreadGroups(qc);
    expect(invalidate.mock.calls.map(([f]) => f?.queryKey)).toEqual([FOLLOWED_GROUPS_KEY]);

    // Nothing to drop: nothing is read, after the 30 s pause too.
    vi.setSystemTime(new Date("2026-11-23T10:01:00Z"));
    qc.setQueryData(FOLLOWED_GROUPS_KEY, [{ id: 2, unreadCount: 0 }]);
    invalidate.mockClear();
    refreshUnreadGroups(qc);
    expect(invalidate).not.toHaveBeenCalled();
  });
});
