import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import { http, HttpResponse, delay } from "msw";
import { setupServer } from "msw/node";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useJoinGroup } from "../useMembers";

/**
 * JOINING HAS TO REACH THE EVENT DISCUSSION, AND IT HAS TO SURVIVE THE
 * DISMISS (OSO-763).
 *
 * `PostJoinPrompt` can send this mutation from under a post on
 * `/begivenheder/[id]`, where the cards come from `useV1EventPosts` — a query
 * that neither polls nor carries an `?ifChanged` token, so nothing else makes
 * it re-read. The first version invalidated it from the component's own
 * `mutate` callback, which TanStack Query drops if the component unmounts
 * first; one tap on the card's X, and the new member went on looking at
 * `can.react: false` cards until a reload.
 */

const server = setupServer();
const meta = { requestId: "req_test" };

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const membership = {
  status: "pending",
  role: "member",
  isFavourite: false,
  showWelcome: false,
};

function setup() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchInterval: false } },
  });
  const invalidated = vi.spyOn(queryClient, "invalidateQueries");
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  return { queryClient, invalidated, wrapper };
}

type InvalidateSpy = { mock: { calls: { 0?: { queryKey?: unknown } }[] } };
const keysOf = (spy: InvalidateSpy) => spy.mock.calls.map((call) => call[0]?.queryKey);

describe("useJoinGroup", () => {
  it("sends one PUT for a double click, and both presses get its answer", async () => {
    let puts = 0;
    server.use(
      http.put("/api/v1/groups/:ref/membership", async () => {
        puts += 1;
        await delay(30);
        return HttpResponse.json({ data: membership, meta });
      }),
    );
    const { wrapper } = setup();
    const { result } = renderHook(() => useJoinGroup("dobbelt"), { wrapper });

    act(() => {
      result.current.mutate(undefined);
      result.current.mutate(undefined);
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(puts).toBe(1);

    // Settled: the next press is a new request.
    act(() => result.current.mutate(undefined));
    await waitFor(() => expect(puts).toBe(2));
  });

  it("invalidates the event discussion alongside the membership reads", async () => {
    server.use(
      http.put("/api/v1/groups/:ref/membership", () =>
        HttpResponse.json({ data: membership, meta }),
      ),
    );
    const { invalidated, wrapper } = setup();
    const { result } = renderHook(() => useJoinGroup("min-gruppe"), { wrapper });

    act(() => result.current.mutate(undefined));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    // The prefix: this hook is handed a group ref, never an event id.
    expect(keysOf(invalidated)).toContainEqual(["v1", "event-posts"]);
  });

  /**
   * The reason it lives in the hook rather than at the call site: this is the
   * dismiss, and a `mutate`-scoped callback would not run at all.
   */
  it("still invalidates it when the caller unmounts before the request settles", async () => {
    server.use(
      http.put("/api/v1/groups/:ref/membership", async () => {
        await delay(30);
        return HttpResponse.json({ data: membership, meta });
      }),
    );
    const { invalidated, wrapper } = setup();
    const { result, unmount } = renderHook(() => useJoinGroup("min-gruppe"), { wrapper });

    act(() => result.current.mutate(undefined));
    unmount();

    await waitFor(() =>
      expect(keysOf(invalidated)).toContainEqual(["v1", "event-posts"]),
    );
  });

  it("reaches a cached event discussion", async () => {
    server.use(
      http.put("/api/v1/groups/:ref/membership", () =>
        HttpResponse.json({ data: membership, meta }),
      ),
    );
    const { queryClient, wrapper } = setup();
    const cardsKey = ["v1", "event-posts", 42];
    queryClient.setQueryData(cardsKey, { pages: [], pageParams: [] });
    const { result } = renderHook(() => useJoinGroup("min-gruppe"), { wrapper });

    act(() => result.current.mutate(undefined));

    await waitFor(() =>
      expect(queryClient.getQueryState(cardsKey)?.isInvalidated).toBe(true),
    );
  });
});
