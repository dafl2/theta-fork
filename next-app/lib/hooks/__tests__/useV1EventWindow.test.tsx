import { describe, it, expect, beforeAll, afterAll, afterEach, beforeEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import type { ReactNode } from "react";
import { useV1EventWindow } from "../useEvents";

/**
 * A CALENDAR THAT DRAWS ONE PAGE OF A MONTH IS A WRONG CALENDAR
 *
 * /begivenheder's calendar asked for `limit: 100` and never called
 * `fetchNextPage`. `MAX_LIMIT` is 100, so a month holding more than that came
 * back with `page.hasMore: true` and nothing acted on it: the days at the end
 * of the month rendered EMPTY and the grid looked entirely correct. Unlike a
 * list, there is no "vis flere" to press — a missing day is indistinguishable
 * from a free one.
 */

const WINDOW = { from: "2030-03-01T00:00:00.000Z", to: "2030-04-01T00:00:00.000Z" };

const requests: { limit: string | null; cursor: string | null }[] = [];

function pageOf(ids: number[], nextCursor: string | null) {
  return HttpResponse.json({
    data: ids.map((id) => ({ id, title: `E${id}`, groups: [] })),
    page: { nextCursor, prevCursor: null, hasMore: nextCursor !== null },
    meta: { requestId: "r" },
  });
}

const server = setupServer(
  http.get("*/api/v1/events", ({ request }) => {
    const url = new URL(request.url);
    requests.push({ limit: url.searchParams.get("limit"), cursor: url.searchParams.get("cursor") });
    switch (url.searchParams.get("cursor")) {
      case null:
        return pageOf([1, 2], "c1");
      case "c1":
        return pageOf([3, 4], "c2");
      default:
        return pageOf([5], null);
    }
  }),
);

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => {
  server.resetHandlers();
  requests.length = 0;
});
afterAll(() => server.close());

let queryClient: QueryClient;
beforeEach(() => {
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});

function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

describe("useV1EventWindow", () => {
  it("walks every page of the window before answering", async () => {
    const { result } = renderHook(() => useV1EventWindow(WINDOW), { wrapper });

    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(result.current.data!.map((e) => e.id)).toEqual([1, 2, 3, 4, 5]);
    expect(requests.map((r) => r.cursor)).toEqual([null, "c1", "c2"]);
  });

  it("never asks for more than the contract's maximum page", () => {
    renderHook(() => useV1EventWindow(WINDOW), { wrapper });
    return waitFor(() => {
      expect(requests.length).toBeGreaterThan(0);
      for (const request of requests) expect(Number(request.limit)).toBeLessThanOrEqual(100);
    });
  });

  it("asks for nothing at all while the calendar is not shown", async () => {
    renderHook(() => useV1EventWindow(WINDOW, { enabled: false }), { wrapper });
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(requests).toHaveLength(0);
  });
});
