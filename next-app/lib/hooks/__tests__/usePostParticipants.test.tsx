import { afterEach, describe, expect, it, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

const { getPostParticipantsMock } = vi.hoisted(() => ({ getPostParticipantsMock: vi.fn() }));
vi.mock("@/lib/api/posts", () => ({ getPostParticipants: getPostParticipantsMock }));

import { usePostParticipants } from "../usePostParticipants";

/**
 * OSO-1047: the post's link goes into the existing thread's draft, and never
 * over what is already written there.
 */
function run(conversationId: number | null) {
  getPostParticipantsMock.mockResolvedValue({ users: [], total: 0, conversationId });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={qc}>{children}</QueryClientProvider>
  );
  return renderHook(() => usePostParticipants(5), { wrapper });
}

const link = () => `${window.location.origin}/opslag/5`;

afterEach(() => localStorage.clear());

describe("usePostParticipants", () => {
  it("puts the link in the existing conversation's draft", async () => {
    const { result } = run(42);
    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(localStorage.getItem("theta:draft:message:42")).toBe(link());
    expect(localStorage.getItem("theta:draft:message:new")).toBeNull();
  });

  it("writes no draft when there is no conversation yet: Ny besked shows the post as a card (OSO-1310)", async () => {
    const { result } = run(null);
    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(Object.keys(localStorage).filter((k) => k.includes("draft"))).toEqual([]);
  });

  it("leaves a draft that is already there alone", async () => {
    localStorage.setItem("theta:draft:message:42", "halvt skrevet");
    const { result } = run(42);
    await waitFor(() => expect(result.current.data).toBeDefined());
    expect(localStorage.getItem("theta:draft:message:42")).toBe("halvt skrevet");
  });
});
