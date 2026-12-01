import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import type { Block } from "@/lib/api/messages";

const { getBlocksMock } = vi.hoisted(() => ({ getBlocksMock: vi.fn() }));

vi.mock("@/lib/api/messages", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/messages")>()),
  getBlocks: getBlocksMock,
}));

import { useIsBlocked } from "../useMessageRequests";

function block(userId: number): Block {
  return {
    user: {
      id: userId as Block["user"]["id"],
      name: `Person ${userId}`,
      avatar: { small: "/a.png", medium: "/a.png", large: "/a.png" },
    },
    createdAt: "2026-01-01T10:00:00Z",
  } as Block;
}

function blockPage(ids: number[], nextCursor: string | null) {
  return {
    items: ids.map(block),
    nextCursor,
    prevCursor: null,
    hasMore: nextCursor !== null,
  };
}

let queryClient: QueryClient;

function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

beforeEach(() => {
  getBlocksMock.mockReset();
  queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
});

describe("useIsBlocked", () => {
  it("asks for the route's maximum, not its default page", async () => {
    getBlocksMock.mockResolvedValueOnce(blockPage([1, 2], null));
    const { result } = renderHook(() => useIsBlocked(2), { wrapper });

    await waitFor(() => expect(result.current.data).toBe(true));
    expect(getBlocksMock).toHaveBeenCalledWith({ cursor: null, limit: 100 });
  });

  it("finds a block past the first page instead of answering 'not blocked'", async () => {
    // The regression this replaces: `useBlockedUsers()` is the inbox's
    // "Blokerede personer" list — one cursor page behind a "Vis flere" button
    // — and the menu derived its label from `.some()` over that. A moderator
    // who blocked forty spammers got "Bloker bruger" on the ones they blocked
    // first, and no way to lift the block from inside the conversation.
    getBlocksMock
      .mockResolvedValueOnce(blockPage([1, 2, 3], "page-2"))
      .mockResolvedValueOnce(blockPage([40, 41], null));

    const { result } = renderHook(() => useIsBlocked(41), { wrapper });

    await waitFor(() => expect(result.current.data).toBe(true));
    expect(getBlocksMock).toHaveBeenNthCalledWith(2, {
      cursor: "page-2",
      limit: 100,
    });
  });

  it("stops at the page that answers, rather than reading the whole list", async () => {
    getBlocksMock
      .mockResolvedValueOnce(blockPage([1, 2, 3], "page-2"))
      .mockResolvedValueOnce(blockPage([40, 41], "page-3"));

    const { result } = renderHook(() => useIsBlocked(40), { wrapper });

    await waitFor(() => expect(result.current.data).toBe(true));
    expect(getBlocksMock).toHaveBeenCalledTimes(2);
  });

  it("answers false once the list runs out", async () => {
    getBlocksMock.mockResolvedValueOnce(blockPage([1, 2], null));
    const { result } = renderHook(() => useIsBlocked(99), { wrapper });

    await waitFor(() => expect(result.current.data).toBe(false));
  });

  it("does not ask at all for a conversation with no single 'them'", async () => {
    const { result } = renderHook(() => useIsBlocked(undefined), { wrapper });
    await waitFor(() => expect(result.current.fetchStatus).toBe("idle"));
    expect(getBlocksMock).not.toHaveBeenCalled();
  });
});
