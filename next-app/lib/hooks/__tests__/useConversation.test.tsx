import { describe, it, expect, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import type { Conversation } from "@/lib/api/messages";

/** A conversation the inbox already lists is there at once, from its row. */
const { getConversationMock } = vi.hoisted(() => ({ getConversationMock: vi.fn(() => new Promise(() => {})) }));

vi.mock("@/lib/api/messages", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/messages")>()),
  getConversation: getConversationMock,
}));

import { useConversation } from "../useConversation";
import { conversationsKey } from "../useConversations";

const row = { id: 7, name: "Strikkeklubben" } as unknown as Conversation;

function withInbox(items: Conversation[]) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  queryClient.setQueryData(conversationsKey, {
    pages: [{ items, nextCursor: null, prevCursor: null, hasMore: false }],
    pageParams: [null],
  });
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  };
}

describe("useConversation", () => {
  it("starts from the inbox's row, without asking again while the inbox is fresh", () => {
    const { result } = renderHook(() => useConversation(7), { wrapper: withInbox([row]) });
    expect(result.current.data).toBe(row);
    expect(getConversationMock).not.toHaveBeenCalled();
  });

  it("waits for the server for a conversation the inbox does not list", () => {
    const { result } = renderHook(() => useConversation(8), { wrapper: withInbox([row]) });
    expect(result.current.data).toBeUndefined();
    expect(getConversationMock).toHaveBeenCalledWith(8);
  });
});
