import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { act } from "react";

/**
 * OSO-573: "Udforsk grupper" paged, and only if you found the button.
 *
 * The data layer was never the problem — `useV1Groups` has been a
 * `useInfiniteQuery` with a cursor since the port. What the grid had instead of
 * a sentinel was a "Vis flere grupper" button, and every other paged list in
 * the app (the home feed, a group's feed, notifications, the moderation queue)
 * loads on scroll. A grid that stops silently reads as the end of the groups.
 */

const query = vi.hoisted(() => ({
  data: { pages: [{ items: [], hasMore: true, nextCursor: "c1", prevCursor: null }] },
  isLoading: false,
  hasNextPage: true,
  isFetchingNextPage: false,
  fetchNextPage: vi.fn(),
}));

const asked = vi.hoisted(() => vi.fn());

vi.mock("@/lib/hooks/useGroups", () => ({
  useV1Groups: (params: unknown) => {
    asked(params);
    return query;
  },
  flatGroups: () => [],
}));

vi.mock("../GroupCard", () => ({
  GroupCard: () => <div data-testid="group-card" />,
}));

import { GroupDiscovery } from "../GroupDiscovery";

/**
 * jsdom ships no IntersectionObserver. This one records what it was told to
 * watch and hands back a trigger, which is the only part the assertions need.
 */
let observed: Element[] = [];
let fire: ((entry: { isIntersecting: boolean }) => void) | null = null;

beforeEach(() => {
  observed = [];
  fire = null;
  query.fetchNextPage.mockClear();
  query.hasNextPage = true;
  query.isFetchingNextPage = false;
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(cb: (entries: { isIntersecting: boolean }[]) => void) {
        fire = (entry) => cb([entry]);
      }
      observe(el: Element) {
        observed.push(el);
      }
      disconnect() {}
      unobserve() {}
    },
  );
});

afterEach(() => vi.unstubAllGlobals());

describe("GroupDiscovery — paging", () => {
  it("watches a sentinel instead of waiting for a click", () => {
    render(<GroupDiscovery />);

    expect(observed).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /Vis flere/ })).toBeNull();
  });

  it("fetches the next page when the sentinel comes into view", () => {
    render(<GroupDiscovery />);

    act(() => fire!({ isIntersecting: true }));

    expect(query.fetchNextPage).toHaveBeenCalledTimes(1);
  });

  it("does not fetch while the sentinel is still off screen", () => {
    render(<GroupDiscovery />);

    act(() => fire!({ isIntersecting: false }));

    expect(query.fetchNextPage).not.toHaveBeenCalled();
  });

  it("shows the loader at once while the next page loads — the reader at the end is waiting already", () => {
    query.isFetchingNextPage = true;
    render(<GroupDiscovery />);

    expect(screen.getByText("Indlæser flere grupper…")).toBeTruthy();
  });

  it("draws the loader where the cards land while a new search loads", () => {
    vi.useFakeTimers();
    try {
      const { rerender } = render(<GroupDiscovery q="" />);
      query.isLoading = true;
      rerender(<GroupDiscovery q="strik" />);
      act(() => vi.advanceTimersByTime(1100));
      expect(screen.getByRole("status")).toBeTruthy();
    } finally {
      query.isLoading = false;
      vi.useRealTimers();
    }
  });

  it("observes nothing once the last page is in", () => {
    query.hasNextPage = false;
    render(<GroupDiscovery />);

    expect(observed).toHaveLength(0);
  });
});

describe("GroupDiscovery — the order", () => {
  it("asks the server in the page's order, Anbefalet when none is given", () => {
    render(<GroupDiscovery q="kajak" />);
    expect(asked).toHaveBeenLastCalledWith({ q: "kajak", sort: "recommended", publicOnly: false });
    render(<GroupDiscovery q="kajak" sort="largest" />);
    expect(asked).toHaveBeenLastCalledWith({ q: "kajak", sort: "largest", publicOnly: false });
  });

  it("asks for the public groups only under Kun offentlige (OSO-1430)", () => {
    render(<GroupDiscovery q="kajak" sort="newest" publicOnly />);
    expect(asked).toHaveBeenLastCalledWith({ q: "kajak", sort: "newest", publicOnly: true });
  });
});
