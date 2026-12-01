import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useStartConversation } from "../useConversations";
import { useAcceptRequest, useDeclineRequest } from "../useConversation";
import { userMessagingKey } from "../useUserMessaging";

/**
 * "DOES A 1:1 WITH THIS PERSON EXIST?" GOES STALE WHEN YOU MAKE ONE.
 *
 * `/beskeder/ny` refuses to open a second thread with somebody on the strength
 * of this cached answer, and it is cached for a minute. Nothing invalidated it,
 * so: pick Ida (cache stores `conversationId: null`), send, land in the thread,
 * press "Ny besked" again inside the minute — `staleTime` means no refetch on
 * mount, the pre-send `null` is served synchronously, and the guard waves
 * through exactly the split conversation it exists to prevent. The profile's
 * "Send besked" read the same stale entry and routed to `/beskeder/ny` instead
 * of opening the thread it had just created.
 *
 * Accepting, declining and leaving move the same answer — `isRequest` flips,
 * or the thread stops being reachable at all — so they invalidate it too,
 * through the shared conversation invalidator.
 */

const meta = { requestId: "req_test" };

const server = setupServer(
  http.post("/api/v1/conversations", () =>
    HttpResponse.json({ data: { id: 99 }, meta }, { status: 201 }),
  ),
  http.post("/api/v1/conversations/:id/accept", () =>
    HttpResponse.json({ data: { id: 99 }, meta }),
  ),
  http.post("/api/v1/conversations/:id/decline", () =>
    HttpResponse.json({ data: { id: 99 }, meta }),
  ),
);

beforeAll(() => server.listen());
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

/** Branded on the wire (`EntityId<"user">`), a plain number everywhere else. */
const IDA = 7 as unknown as Parameters<
  ReturnType<typeof useStartConversation>["mutateAsync"]
>[0]["recipientUserIds"][number];

function setup() {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  // What the screen was told before the write: no thread with Ida yet.
  queryClient.setQueryData([...userMessagingKey, IDA], {
    canMessage: true,
    reason: null,
    conversationId: null,
    isRequest: null,
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
  return { queryClient, wrapper };
}

/** Will the next reader be given the cached answer, or go and ask again? */
const stale = (queryClient: QueryClient) =>
  queryClient.getQueryState([...userMessagingKey, IDA])?.isInvalidated === true;

describe("the user-messaging answer is invalidated by every write that moves it", () => {
  it("does not serve a pre-send 'no thread' after starting one", async () => {
    const { queryClient, wrapper } = setup();
    const { result } = renderHook(() => useStartConversation(), { wrapper });

    expect(stale(queryClient)).toBe(false);
    await result.current.mutateAsync({
      recipientUserIds: [IDA],
      bodyMarkdown: "Hej Ida",
    });

    await waitFor(() => expect(stale(queryClient)).toBe(true));
  });

  it("does not serve 'this is still a request' after accepting one", async () => {
    const { queryClient, wrapper } = setup();
    const { result } = renderHook(() => useAcceptRequest(99), { wrapper });

    await result.current.mutateAsync(undefined);

    await waitFor(() => expect(stale(queryClient)).toBe(true));
  });

  it("does not serve a thread that has just been declined away", async () => {
    const { queryClient, wrapper } = setup();
    const { result } = renderHook(() => useDeclineRequest(99), { wrapper });

    await result.current.mutateAsync(undefined);

    await waitFor(() => expect(stale(queryClient)).toBe(true));
  });
});
