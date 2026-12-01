import { describe, it, expect, vi } from "vitest";
import { act } from "react";
import { renderToString } from "react-dom/server";
import { hydrateRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import type { Me } from "@theta/api-client";
import { meKey } from "@/lib/hooks/useCurrentUser";
import { MemberGrid } from "../MemberGrid";

vi.mock("next/navigation", () => ({
  usePathname: () => "/grupper/aaben/medlemmer",
}));

// A members query that never answers, but is gated by `enabled` the real way —
// whether it is loading is exactly what differed between server and browser.
vi.mock("@/lib/hooks/useMembers", () => ({
  useV1Members: (ref: string, _params: unknown, { enabled }: { enabled: boolean }) =>
    useQuery({ queryKey: ["members", ref], queryFn: () => new Promise(() => {}), enabled }),
  flatMembers: () => [],
}));

describe("MemberGrid — hydrating after `/me` has already answered (Sentry THETA-APP-F)", () => {
  // The server has no `/me`, so the list query is off. A signed-in answer
  // already in the browser's cache turned the query on for the hydrating
  // render, the two drew different things, and React threw the page away
  // (replay of 2026-10-07 11:08). Both now draw the same nothing while the
  // list is on its way (`isPending` is the same on both sides; the loader
  // comes a second later, after hydration).
  it("hydrates onto the server's HTML for a signed-in reader, then loads the list", async () => {
    const ui = (client: QueryClient) => (
      <QueryClientProvider client={client}>
        <MemberGrid groupRef="aaben" memberCount={12} />
      </QueryClientProvider>
    );
    const container = document.createElement("div");
    container.innerHTML = renderToString(ui(new QueryClient()));
    document.body.appendChild(container);
    expect(container.querySelector("[role=status]")).toBeNull();

    const browser = new QueryClient();
    browser.setQueryData(meKey, { id: 5, name: "Mette", avatar: { small: "", medium: "", large: "" }, can: { administerSite: false } } as unknown as Me);
    const onRecoverableError = vi.fn();
    const root = await act(async () => hydrateRoot(container, ui(browser), { onRecoverableError }));

    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(container.querySelector("[role=status]")).toBeNull();
    act(() => root.unmount());
    container.remove();
  });
});
