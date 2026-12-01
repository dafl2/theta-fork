import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { ThetaError } from "@theta/api-client";
import { useV1Members, flatMembers } from "../useMembers";

/**
 * OSO-765: a backend from before `?sort=` answers the unknown param with a
 * 400. During a rollout the web can be ahead of it, so the facepile asks
 * again without `sort` rather than losing the row.
 */
const GET = vi.fn();
vi.mock("@/lib/api/theta", () => ({
  thetaApi: { http: { GET: (...args: unknown[]) => GET(...args) } },
  pageOf: (r: { items: unknown[] }) => ({ items: r.items, nextCursor: null, prevCursor: null, hasMore: false }),
  dataOf: vi.fn(),
}));
vi.mock("@/lib/hooks/useGroupPage", () => ({ invalidateGroupDocuments: vi.fn() }));

function makeWrapper() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
  };
}

const queryOf = (call: unknown[]) =>
  (call[1] as { params: { query: Record<string, unknown> } }).params.query;

beforeEach(() => {
  GET.mockReset();
});

describe("useV1Members with sort", () => {
  it("asks again in join order when the backend refuses `sort` with a 400", async () => {
    GET.mockImplementation(async (_path: string, init: { params: { query: { sort?: string } } }) => {
      if (init.params.query.sort) {
        throw new ThetaError({ code: "validation" as never, message: "bad", status: 400 });
      }
      return { items: [{ user: { id: 1 } }] };
    });

    const { result } = renderHook(() => useV1Members("g", { limit: 8, sort: "avatarFirst" }), { wrapper: makeWrapper() });

    await waitFor(() => expect(flatMembers(result.current.data)).toHaveLength(1));
    expect(GET).toHaveBeenCalledTimes(2);
    expect(queryOf(GET.mock.calls[0]!).sort).toBe("avatarFirst");
    expect(queryOf(GET.mock.calls[1]!)).not.toHaveProperty("sort");
  });

  it("does not retry another refusal", async () => {
    GET.mockRejectedValue(new ThetaError({ code: "forbidden" as never, message: "no", status: 403 }));

    const { result } = renderHook(() => useV1Members("g", { sort: "avatarFirst" }), { wrapper: makeWrapper() });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(GET).toHaveBeenCalledTimes(1);
  });
});
