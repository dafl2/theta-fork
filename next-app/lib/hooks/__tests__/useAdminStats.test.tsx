import { describe, it, expect, beforeAll, afterAll, afterEach, beforeEach, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

/**
 * AN ADMIN-ONLY READ MUST NOT BE ISSUED BY SOMEBODY WHO IS NOT AN ADMIN —
 * AND ITS REFUSAL MUST NOT BE RETRIED
 *
 * `app/admin/page.tsx` and `app/admin/feedback/page.tsx` call these hooks
 * ABOVE the `if (!me?.can.administerSite)` guard — they have to, hooks cannot
 * be conditional — and neither hook set `enabled` or a retry predicate. So an
 * ordinary member following a stale `/admin` link sent `GET /admin/stats`,
 * which is `visibility: STAFF` and answers 403, and the global `retry: 1` in
 * lib/query-client.ts sent it a SECOND time before the screen settled on
 * "Ingen adgang".
 *
 * Both halves are fixed in the hooks rather than on the pages, because a gate
 * that lives on the page is a gate the next page forgets: the capability that
 * decides whether the screen renders is the same one that decides whether the
 * request is worth making (D11), so the hook reads it itself.
 */
const meta = { requestId: "req_test" };

let statsRequests = 0;
let feedbackRequests = 0;

const server = setupServer(
  http.get("*/api/v1/admin/stats", () => {
    statsRequests++;
    return HttpResponse.json(
      { error: { code: "forbidden", message: "Du har ikke adgang til dette.", fields: null, retryAfter: null }, meta },
      { status: 403 },
    );
  }),
  http.get("*/api/v1/admin/feedbacks", () => {
    feedbackRequests++;
    return HttpResponse.json(
      { error: { code: "forbidden", message: "Du har ikke adgang til dette.", fields: null, retryAfter: null }, meta },
      { status: 403 },
    );
  }),
);

beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => {
  server.resetHandlers();
  vi.resetModules();
});
afterAll(() => server.close());

beforeEach(() => {
  statsRequests = 0;
  feedbackRequests = 0;
});

/**
 * The global default this app really runs with — `retry: 1` — not `false`.
 * Setting `retry: false` in the wrapper would make the second half of this
 * file pass no matter what the hook does.
 */
function wrapperWithAppDefaults() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: 1, retryDelay: 1 } } });
  return function Wrapper({ children }: { children: ReactNode }) {
    return <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
  };
}

/** Stand in for `GET /me`, which the hooks now consult before firing. */
function mockMe(administerSite: boolean | "loading") {
  vi.doMock("@/lib/hooks/useCurrentUser", () => ({
    useMe: () =>
      administerSite === "loading"
        ? { data: undefined, isLoading: true }
        : { data: { id: 1, name: "Ida", can: { administerSite } }, isLoading: false },
  }));
}

describe("useAdminStats", () => {
  it("does not ask for admin-only data when the viewer is not an admin", async () => {
    mockMe(false);
    const { useAdminStats } = await import("../useAdminStats");
    const { result } = renderHook(() => useAdminStats(), {
      wrapper: wrapperWithAppDefaults(),
    });

    // Give any request that WOULD be issued time to be issued.
    await new Promise((r) => setTimeout(r, 50));
    expect(statsRequests, "a non-admin must not issue an admin-only read").toBe(0);
    expect(result.current.isError).toBe(false);
  });

  it("does not ask while `GET /me` has not answered yet", async () => {
    mockMe("loading");
    const { useAdminStats } = await import("../useAdminStats");
    renderHook(() => useAdminStats(), { wrapper: wrapperWithAppDefaults() });

    await new Promise((r) => setTimeout(r, 50));
    expect(statsRequests).toBe(0);
  });

  it("asks once — and only once — when an admin is refused anyway", async () => {
    mockMe(true);
    const { useAdminStats } = await import("../useAdminStats");
    const { result } = renderHook(() => useAdminStats(), {
      wrapper: wrapperWithAppDefaults(),
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
    // A 403 is a decision. Retrying it asks the same question again and gets
    // the same answer, one round trip later.
    expect(statsRequests, "a 4xx refusal must not be retried").toBe(1);
  });
});

describe("useAdminFeedbacks", () => {
  it("does not ask for the feedback queue when the viewer is not an admin", async () => {
    mockMe(false);
    const { useAdminFeedbacks } = await import("../useAdminFeedbacks");
    renderHook(() => useAdminFeedbacks(), { wrapper: wrapperWithAppDefaults() });

    await new Promise((r) => setTimeout(r, 50));
    expect(feedbackRequests).toBe(0);
  });

  it("asks once — and only once — when an admin is refused anyway", async () => {
    mockMe(true);
    const { useAdminFeedbacks } = await import("../useAdminFeedbacks");
    const { result } = renderHook(() => useAdminFeedbacks(), {
      wrapper: wrapperWithAppDefaults(),
    });

    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(feedbackRequests, "a 4xx refusal must not be retried").toBe(1);
  });
});
