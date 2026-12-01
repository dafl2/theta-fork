import { describe, it, expect, vi } from "vitest";
import { act, render, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import type { ReactNode } from "react";
import type { Group } from "@theta/api-client";
import { useCachedGroup } from "../useKnownGroup";
import { groupDocumentKey } from "../useGroupPage";
import { MY_GROUPS_KEY } from "../myGroupsKey";

/**
 * THE HEADER READS THE GROUP, IT NEVER ASKS FOR IT (OSO-1282 review). A query
 * the header created first would be seeded from the side menu's copy, and the
 * group page's server document would no longer be where the page starts.
 */
describe("useCachedGroup", () => {
  function setup() {
    const queryClient = new QueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
    );
    const hook = renderHook(() => useCachedGroup("strik"), { wrapper });
    return { queryClient, hook };
  }

  it("creates no query for the group, even when a list already holds it", async () => {
    const { queryClient, hook } = setup();
    expect(hook.result.current).toBeNull();
    const listed = { id: 42, slug: "strik", name: "Strik" } as unknown as Group;
    act(() => {
      queryClient.setQueryData(MY_GROUPS_KEY, [listed]);
    });
    await waitFor(() => expect(hook.result.current).toBe(listed));
    expect(queryClient.getQueryCache().find({ queryKey: groupDocumentKey("strik"), exact: true })).toBeUndefined();
  });

  it("follows the group page's document as it arrives and changes", async () => {
    const { queryClient, hook } = setup();
    const first = { id: 42, slug: "strik", name: "Strik" } as unknown as Group;
    act(() => {
      queryClient.setQueryData(groupDocumentKey("strik"), first);
    });
    await waitFor(() => expect(hook.result.current).toBe(first));
    const renamed = { ...first, name: "Strikkeklubben" } as Group;
    act(() => {
      queryClient.setQueryData(groupDocumentKey("strik"), renamed);
    });
    // `setQueryData` shares structure with the previous copy, so equal, not identical.
    await waitFor(() => expect(hook.result.current).toEqual(renamed));
  });

  it("does not redraw its component while another one is drawing and makes a query", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const queryClient = new QueryClient();
      const Header = () => <>{useCachedGroup("strik")?.name}</>;
      // A list of groups, as Find grupper reads: one of the queries the header listens to.
      const Asker = () => {
        useQuery({ queryKey: ["v1", "groups", "search"], queryFn: () => new Promise<never>(() => {}) });
        return null;
      };
      const listed = { id: 42, slug: "strik", name: "Strik" } as unknown as Group;
      const view = render(<QueryClientProvider client={queryClient}><Header /></QueryClientProvider>);
      // Not in act(): act would flush the news before the next render and hide the bug.
      queryClient.setQueryData(MY_GROUPS_KEY, [listed]);
      view.rerender(<QueryClientProvider client={queryClient}><Header /><Asker /></QueryClientProvider>);
      await waitFor(() => expect(view.container.textContent).toBe("Strik"));
      expect(error.mock.calls.flat().join(" ")).not.toMatch(/while rendering a different component/);
    } finally {
      error.mockRestore();
    }
  });
});
