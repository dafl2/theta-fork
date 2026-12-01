import { describe, it, expect, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import type { Group } from "@theta/api-client";
import type { ThetaEvent } from "../useEvents";

/** A group or an event a list already showed is there at once, from its row. */
const { getMock } = vi.hoisted(() => ({ getMock: vi.fn(() => new Promise(() => {})) }));
vi.mock("@/lib/api/theta", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/api/theta")>();
  return { ...real, thetaApi: { ...real.thetaApi, group: getMock, http: { ...real.thetaApi.http, GET: getMock } } };
});

import { knownGroup } from "../useGroupPage";
import { useV1Event } from "../useEvents";

const page = <T,>(items: T[]) => ({
  pages: [{ items, nextCursor: null, prevCursor: null, hasMore: false }],
  pageParams: [null],
});

function client() {
  // The app's own default (`lib/query-client.ts`): a read a minute old is fresh.
  return new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 60 * 1000 } } });
}

describe("a row seen in a list", () => {
  it("is the group the group page starts from — Find grupper's list", () => {
    const queryClient = client();
    const group = { id: 4, slug: "strik" } as unknown as Group;
    queryClient.setQueryData(["v1", "groups", "", "", "", false], page([group]));
    expect(knownGroup(queryClient, "strik")).toBe(group);
    expect(knownGroup(queryClient, "4")).toBe(group);
    expect(knownGroup(queryClient, "andet")).toBeNull();
  });

  it("is the event the event page starts from, without asking again while the list is fresh", () => {
    const queryClient = client();
    const event = { id: 9, title: "Kage" } as unknown as ThetaEvent;
    queryClient.setQueryData(["v1", "events", "strik"], page([event]));
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
    const { result } = renderHook(() => useV1Event(9), { wrapper });
    expect(result.current.data).toBe(event);
    expect(getMock).not.toHaveBeenCalled();
  });
});
