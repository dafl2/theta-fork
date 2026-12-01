import { it, expect, beforeAll, afterAll, afterEach, vi } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useMoveGroup, useUpdateGroup } from "../useGroups";
import { groupDocumentKey } from "../useGroupPage";

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledRequest: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

it("saving a group (a pin set or removed) invalidates the map's pins and the nearest list (OSO-1344)", async () => {
  server.use(
    http.patch("*/api/v1/groups/g1", () =>
      HttpResponse.json({ data: { id: 1, slug: "g1", name: "G" }, meta: { requestId: "t" } }),
    ),
  );
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const spy = vi.spyOn(queryClient, "invalidateQueries");
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  const { result } = renderHook(() => useUpdateGroup("g1"), { wrapper });
  act(() => result.current.mutate({ point: null } as never));
  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  const keys = spy.mock.calls.map((c) => (c[0] as { queryKey: unknown[] }).queryKey.join("/"));
  expect(keys).toContain("v1/group-points");
  expect(keys).toContain("v1/groups-near");
});

function keysAfter(spy: { mock: { calls: unknown[][] } }) {
  return spy.mock.calls.map((c) => (c[0] as { queryKey: unknown[] }).queryKey.join("/"));
}

it("an audience change re-reads the member lists, since it removed members (D5)", async () => {
  server.use(
    http.patch("*/api/v1/groups/g1", () =>
      HttpResponse.json({ data: { id: 1, slug: "g1", name: "G" }, meta: { requestId: "t" } }),
    ),
  );
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const spy = vi.spyOn(queryClient, "invalidateQueries");
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  const { result } = renderHook(() => useUpdateGroup("g1"), { wrapper });

  act(() => result.current.mutate({ name: "G" } as never));
  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  expect(keysAfter(spy)).not.toContain("v1/members");

  act(() => result.current.mutate({ audience: "parentMembers", confirmRemovals: true } as never));
  await waitFor(() => expect(keysAfter(spy)).toContain("v1/members"));
});

it("a move re-reads the member lists, since an attach can remove members (D13)", async () => {
  server.use(
    http.post("*/api/v1/groups/g1/move", () =>
      HttpResponse.json({ data: { id: 1, slug: "g1", name: "G" }, meta: { requestId: "t" } }),
    ),
  );
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const spy = vi.spyOn(queryClient, "invalidateQueries");
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  const { result } = renderHook(() => useMoveGroup("g1"), { wrapper });

  act(() => result.current.mutate({ parentGroupId: 2 } as never));
  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  expect(keysAfter(spy)).toContain("v1/members");
});

it("a move writes the moved group into its document before the re-read lands (D13)", async () => {
  const moved = { id: 1, slug: "g1", name: "G", depth: 1, ancestors: [] };
  server.use(
    http.post("*/api/v1/groups/g1/move", () => HttpResponse.json({ data: moved, meta: { requestId: "t" } })),
  );
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  queryClient.setQueryData(groupDocumentKey("g1"), { id: 1, slug: "g1", name: "G", depth: 2, ancestors: [{ id: 7 }] });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  const { result } = renderHook(() => useMoveGroup("g1"), { wrapper });

  act(() => result.current.mutate({ parentGroupId: null, privacyLevel: "private_group" } as never));
  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  expect(queryClient.getQueryData(groupDocumentKey("g1"))).toEqual(moved);
});

it("a setting saved is written into the group's document before the re-read lands (OSO-1420)", async () => {
  const saved = { id: 1, slug: "g1", name: "G", customEmojisWhoCanAdd: "members" };
  server.use(http.patch("*/api/v1/groups/g1", () => HttpResponse.json({ data: saved, meta: { requestId: "t" } })));
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  queryClient.setQueryData(groupDocumentKey("g1"), { id: 1, slug: "g1", name: "G", customEmojisWhoCanAdd: "admins_only" });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  const { result } = renderHook(() => useUpdateGroup("g1"), { wrapper });

  act(() => result.current.mutate({ customEmojisWhoCanAdd: "members" }));
  await waitFor(() => expect(result.current.isSuccess).toBe(true));
  expect(queryClient.getQueryData(groupDocumentKey("g1"))).toEqual(saved);
});

it("sends one group's saves one at a time, so the later answer is the one kept (OSO-1420)", async () => {
  const sent: unknown[] = [];
  const held: (() => void)[] = [];
  server.use(
    http.patch("*/api/v1/groups/g1", async ({ request }) => {
      const body = (await request.json()) as { hiddenTabs: string[] };
      sent.push(body);
      await new Promise<void>((resolve) => held.push(resolve));
      return HttpResponse.json({ data: { id: 1, slug: "g1", name: "G", ...body }, meta: { requestId: "t" } });
    }),
  );
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>;
  // Two pages' saves (Faner and another), each with its own mutation.
  const first = renderHook(() => useUpdateGroup("g1"), { wrapper });
  const second = renderHook(() => useUpdateGroup("g1"), { wrapper });

  act(() => first.result.current.mutate({ hiddenTabs: ["medier"] }));
  act(() => second.result.current.mutate({ hiddenTabs: ["medier", "dokumenter"] }));
  await waitFor(() => expect(sent).toHaveLength(1));
  // The second waits for the first's answer.
  await new Promise((r) => setTimeout(r, 50));
  expect(sent).toHaveLength(1);

  await act(async () => held[0]!());
  await waitFor(() => expect(sent).toHaveLength(2));
  await act(async () => held[1]!());
  await waitFor(() => expect(second.result.current.isSuccess).toBe(true));
  expect(queryClient.getQueryData(groupDocumentKey("g1"))).toMatchObject({ hiddenTabs: ["medier", "dokumenter"] });
});
