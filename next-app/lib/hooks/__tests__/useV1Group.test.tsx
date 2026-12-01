import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import type { Group } from "@theta/api-client";
import { groupDocumentKey, useV1Group } from "../useGroupPage";
import { thetaApi } from "@/lib/api/theta";

vi.mock("@/lib/api/theta", () => ({
  thetaApi: { group: vi.fn() },
}));
const mockedGroup = vi.mocked(thetaApi.group);

/**
 * APPROVED, AND STILL LOCKED OUT (OSO-1475). The applicant's copy of the group
 * (`pending`, read when they applied) was fresh for five minutes, and the
 * fresh server seed the layout hands down was ignored because the cache was
 * not empty. Opening the group from the approval notification drew the old
 * copy until a reload.
 */
function doc(status: "pending" | "active"): Group {
  return {
    id: 1,
    slug: "alfa",
    name: "Alfa",
    viewerMembership: { status, role: "member", isFavourite: false, showWelcome: false },
    can: { readContent: status === "active" },
  } as unknown as Group;
}

let queryClient: QueryClient;
function wrapper({ children }: { children: ReactNode }) {
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
}

beforeEach(() => {
  mockedGroup.mockReset();
  mockedGroup.mockResolvedValue(doc("active"));
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
});

describe("useV1Group", () => {
  it("reads a pending applicant's cached copy again, however fresh", async () => {
    queryClient.setQueryData(groupDocumentKey("alfa"), doc("pending"));
    const { result } = renderHook(() => useV1Group("alfa"), { wrapper });

    await waitFor(() => expect(result.current.data?.viewerMembership?.status).toBe("active"));
    expect(mockedGroup).toHaveBeenCalledTimes(1);
  });

  it("reads again when the server's seed disagrees with the cached copy", async () => {
    // An active member's copy is kept for five minutes: only the seed says otherwise.
    queryClient.setQueryData(groupDocumentKey("alfa"), { ...doc("active"), viewerMembership: null, can: { readContent: false } });
    const { result } = renderHook(() => useV1Group("alfa", doc("active")), { wrapper });

    await waitFor(() => expect(result.current.data?.viewerMembership?.status).toBe("active"));
    expect(mockedGroup).toHaveBeenCalledTimes(1);
  });

  it("keeps an active member's fresh copy without asking, seed or not", async () => {
    queryClient.setQueryData(groupDocumentKey("alfa"), doc("active"));
    renderHook(() => useV1Group("alfa", doc("active")), { wrapper });
    renderHook(() => useV1Group("alfa"), { wrapper });

    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(mockedGroup).not.toHaveBeenCalled();
  });
});
