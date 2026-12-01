import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { NavigationPendingProvider, PendingOutlet, useClaimPending, usePendingNavigation } from "../NavigationPending";
import { useShownPathname } from "../NavigationPendingContext";

/**
 * A TAPPED LINK ANSWERS AT ONCE: the page it goes to stands in its placeholder
 * until that page arrives, and the page you were on waits hidden.
 */

const route = vi.hoisted(() => ({ pathname: "/beskeder" }));
vi.mock("next/navigation", () => ({ usePathname: () => route.pathname }));
vi.mock("../SideMenu", () => ({ SideMenu: () => null }));
vi.mock("@/experiments/channels/mode", () => ({ useChannelMode: () => false }));

/** A router link: it cancels the browser's own load, as `next/link` does. */
function RouterLink({ href, children }: { href: string; children: string }) {
  return (
    <a href={href} onClick={(e) => e.preventDefault()}>
      {children}
    </a>
  );
}

function page(extra?: React.ReactNode) {
  return (
    <NavigationPendingProvider>
      <p>Den side du er på</p>
      <RouterLink href="/grupper/opret">Opret</RouterLink>
      <nav data-own-pending>
        <RouterLink href="/feed">tab</RouterLink>
      </nav>
      {extra}
    </NavigationPendingProvider>
  );
}

const current = () => screen.getByText("Den side du er på").closest(".hidden");

describe("a tapped link", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    route.pathname = "/beskeder";
    window.history.replaceState({}, "", "/beskeder");
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("shows the page it goes to at once, and keeps this one hidden until it arrives", () => {
    const { rerender } = render(page());
    fireEvent.click(screen.getByText("Opret"));
    expect(screen.getByText("Opret ny gruppe")).toBeTruthy();
    expect(current()).toBeTruthy();

    route.pathname = "/grupper/opret";
    rerender(page());
    expect(screen.queryByText("Opret ny gruppe")).toBeNull();
    expect(current()).toBeNull();
  });

  it("tells what is drawn outside it (the site header) which page is showing", () => {
    function Outside() {
      return <p data-testid="outside">{useShownPathname()}</p>;
    }
    const { rerender } = render(<><Outside />{page()}</>);
    fireEvent.click(screen.getByText("Opret"));
    expect(screen.getByTestId("outside").textContent).toBe("/grupper/opret");

    route.pathname = "/grupper/opret";
    rerender(<><Outside />{page()}</>);
    expect(screen.getByTestId("outside").textContent).toBe("/grupper/opret");
  });

  it("leaves alone a new tab, a tab row's own and a link to this page", () => {
    render(page(<RouterLink href="/beskeder">Here</RouterLink>));
    fireEvent.click(screen.getByText("Opret"), { metaKey: true });
    fireEvent.click(screen.getByText("tab"));
    fireEvent.click(screen.getByText("Here"));
    expect(current()).toBeNull();
  });

  it("is drawn by the innermost place that knows the page", () => {
    const claims = (path: string) => path.startsWith("/grupper/");
    render(
      page(
        <PendingOutlet claims={claims} placeholder={(path) => <p>inner {path}</p>}>
          <p>inner page</p>
        </PendingOutlet>,
      ),
    );
    fireEvent.click(screen.getByText("Opret"));
    expect(screen.getByText("inner /grupper/opret")).toBeTruthy();
    expect(screen.queryByText("Opret ny gruppe")).toBeNull();
    expect(current()).toBeNull();
  });

  it("gives the page you were on back after a step back", () => {
    render(page());
    fireEvent.click(screen.getByText("Opret"));
    fireEvent(window, new PopStateEvent("popstate"));
    expect(current()).toBeNull();
  });

  it("leaves a page that answers its own links as it is, following the tap itself", () => {
    const claims = (path: string) => path.startsWith("/beskeder/");
    function Inbox() {
      useClaimPending(claims);
      return <p>åben: {usePendingNavigation() ?? "ingen"}</p>;
    }
    render(page(<><Inbox /><RouterLink href="/beskeder/7">Samtale</RouterLink></>));
    fireEvent.click(screen.getByText("Samtale"));
    expect(current()).toBeNull();
    expect(screen.getByText("åben: /beskeder/7")).toBeTruthy();
  });
});
