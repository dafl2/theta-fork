import { describe, it, expect, vi } from "vitest";
import { act } from "react";
import { renderToString } from "react-dom/server";
import { hydrateRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { meKey } from "@/lib/hooks/useCurrentUser";
import GrupperPage from "../page";

// jsdom has no IntersectionObserver (the page's to-the-top arrow watches its head).
vi.stubGlobal(
  "IntersectionObserver",
  class {
    observe() {}
    disconnect() {}
  },
);

vi.mock("next/link", () => ({
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode; [k: string]: unknown }) => (
    <a href={href} {...rest}>{children}</a>
  ),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/hooks/useTitle", () => ({ useTitle: () => {} }));
vi.mock("@/components/GroupDiscovery", () => ({ GroupDiscovery: () => null }));
vi.mock("@/components/GroupExploreMap", () => ({ GroupExploreMap: () => null }));

describe("GrupperPage — hydrating after `/me` has already answered (OSO-938, Sentry THETA-APP-F)", () => {
  // The server never has `/me`, so the HTML carries the create button in its
  // not-ready state. The page hydrates behind `loading.tsx`'s boundary, after
  // the header has started `/me`; when a signed-out answer lands first, the
  // hydrating render used to drop the button and React threw the tree away.
  it("hydrates onto the server's HTML for a signed-out visitor, then drops the button", async () => {
    const container = document.createElement("div");
    container.innerHTML = renderToString(
      <QueryClientProvider client={new QueryClient()}>
        <GrupperPage />
      </QueryClientProvider>,
    );
    document.body.appendChild(container);
    expect(container.querySelector('a[href="/grupper/opret"]')).not.toBeNull();

    // The real `useMe`, with the signed-out answer already in the browser's cache.
    const browser = new QueryClient();
    browser.setQueryData(meKey, null);
    const onRecoverableError = vi.fn();
    const root = await act(async () =>
      hydrateRoot(
        container,
        <QueryClientProvider client={browser}>
          <GrupperPage />
        </QueryClientProvider>,
        { onRecoverableError },
      ),
    );

    expect(onRecoverableError).not.toHaveBeenCalled();
    expect(container.querySelector('a[href="/grupper/opret"]')).toBeNull();
    act(() => root.unmount());
    container.remove();
  });
});
