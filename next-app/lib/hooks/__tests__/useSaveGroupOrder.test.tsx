import { it, expect, beforeAll, afterAll, afterEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import { http, HttpResponse, delay } from "msw";
import { setupServer } from "msw/node";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { MY_GROUPS_KEY, useSaveGroupOrder } from "../useMyGroups";

/**
 * A FAILED SAVE MUST NOT UNDO A LATER ONE. Each save of the order carries the
 * whole list; one that fails used to put back the list from before it, which
 * also wiped a move made after it that the server had saved. It reads the
 * order back from the server instead.
 */

const server = setupServer();
const meta = { requestId: "req_test" };
beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

const g = (id: number) => ({ id, slug: `g${id}`, name: `G${id}` });

it("reads the order back after a failed save, keeping a later move the server took", async () => {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  queryClient.setQueryData(MY_GROUPS_KEY, [g(1), g(2), g(3)]);
  let puts = 0;
  let stored = [1, 2, 3];
  server.use(
    http.put("*/api/v1/me/group-order", async ({ request }) => {
      puts += 1;
      const { groupIds } = (await request.json()) as { groupIds: number[] };
      if (puts === 1) {
        await delay(20);
        return HttpResponse.json({ error: { code: "internal" }, meta }, { status: 500 });
      }
      stored = groupIds;
      return HttpResponse.json({ data: null, meta });
    }),
    http.get("*/api/v1/groups", () => HttpResponse.json({ data: stored.map(g), meta, page: { hasMore: false, nextCursor: null } })),
  );
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  const { result } = renderHook(() => useSaveGroupOrder(), { wrapper });

  act(() => result.current.mutate([2, 1, 3] as never)); // fails
  act(() => result.current.mutate([3, 2, 1] as never)); // saves

  await waitFor(() => expect(puts).toBe(2));
  await waitFor(() =>
    expect((queryClient.getQueryData(MY_GROUPS_KEY) as { id: number }[]).map((x) => x.id)).toEqual([3, 2, 1]),
  );
});

