import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { __resetRouteHistory, recordRoute } from "@/lib/routeHistory";

const back = vi.spyOn(window.history, "back").mockImplementation(() => {});

vi.mock("next/link", () => ({
  default: ({ children, href, ...rest }: { children: React.ReactNode; href: string }) => (
    <a href={href} {...rest}>{children}</a>
  ),
}));

import { BackLink, BackLinkPlaceholder } from "../BackLink";
import { OutletContext } from "../NavigationPendingContext";

describe("BackLink", () => {
  beforeEach(() => {
    back.mockClear();
    __resetRouteHistory();
    window.history.replaceState(null, "", "/begivenheder/7");
  });

  it("steps back when the page behind is the one its label names", () => {
    recordRoute("/begivenheder");
    recordRoute("/begivenheder/7");
    render(<BackLink href="/begivenheder">Begivenheder</BackLink>);

    const followed = fireEvent.click(screen.getByRole("link", { name: "Tilbage til Begivenheder" }));
    expect(back).toHaveBeenCalledOnce();
    expect(followed).toBe(false); // the link itself was not followed
  });

  it("is led by the chevron when a click steps back, showing only where it goes", () => {
    recordRoute("/notifikationer");
    recordRoute("/begivenheder/7");
    render(<BackLink href="/notifikationer">Notifikationer</BackLink>);

    // "‹ Notifikationer" for the eye; the chevron's "back" spelled out for a screen reader.
    const link = screen.getByRole("link", { name: "Tilbage til Notifikationer" });
    expect(link.textContent).toBe("Notifikationer");
    expect(link.getAttribute("href")).toBe("/notifikationer");
    expect(link.firstElementChild?.tagName.toLowerCase()).toBe("svg");
    expect(link.firstElementChild?.getAttribute("aria-hidden")).toBe("true");
  });

  /**
   * OSO-1315 A. The "‹" promises the browser's back. Where a click goes
   * forward instead (opened from the bell, a shared link), the chip is a link
   * up to its target and says so: no chevron, no "Tilbage til".
   */
  it("goes on to its href, as a link up with no chevron, when the page behind is another (a notification)", () => {
    recordRoute("/notifikationer");
    recordRoute("/begivenheder/7");
    render(<BackLink href="/begivenheder">Begivenheder</BackLink>);

    const link = screen.getByRole("link", { name: "Begivenheder" });
    expect(link.querySelector("svg")).toBeNull();
    const followed = fireEvent.click(link);
    expect(back).not.toHaveBeenCalled();
    expect(followed).toBe(true);
  });

  it("steps back to any page the caller says the label names", () => {
    recordRoute("/grupper/haven/begivenheder");
    recordRoute("/begivenheder/7");
    render(
      <BackLink href="/begivenheder" stepsBackFrom={(before) => before.endsWith("/begivenheder")}>
        Begivenheder
      </BackLink>,
    );

    fireEvent.click(screen.getByRole("link", { name: "Tilbage til Begivenheder" }));
    expect(back).toHaveBeenCalledOnce();
  });

  it("opens its href, as a link up, when nothing in the app is behind this page (a shared link)", () => {
    recordRoute("/begivenheder/7");
    render(<BackLink href="/begivenheder">Begivenheder</BackLink>);

    const link = screen.getByRole("link", { name: "Begivenheder" });
    expect(link.querySelector("svg")).toBeNull();
    const followed = fireEvent.click(link);
    expect(back).not.toHaveBeenCalled();
    expect(followed).toBe(true);
  });

  it("leads a link up to a group with the group's picture", () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <BackLink href="/grupper/haven" group={{ id: 3, name: "Haven" }}>Haven</BackLink>
      </QueryClientProvider>,
    );

    const link = screen.getByRole("link", { name: "Haven" });
    expect(link.querySelector("svg")).toBeNull();
    // The picture is for the eye; the name is the link's.
    expect(link.firstElementChild?.getAttribute("aria-hidden")).toBe("true");
    expect(link.textContent).toContain("Haven");
  });

  it("shows the chevron, the group's picture and its name, back or up, when asked for the picture", () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const chip = () => (
      <QueryClientProvider client={qc}>
        <BackLink href="/grupper/haven" group={{ id: 3, name: "Haven" }} picture>Haven</BackLink>
      </QueryClientProvider>
    );
    const { unmount } = render(chip());
    const up = screen.getByRole("link", { name: "Tilbage til Haven" });
    expect(up.firstElementChild?.tagName.toLowerCase()).toBe("svg");
    expect(up.children[1]?.getAttribute("aria-hidden")).toBe("true");
    unmount();

    recordRoute("/grupper/haven");
    recordRoute("/begivenheder/7");
    render(chip());
    const back = screen.getByRole("link", { name: "Tilbage til Haven" });
    expect(back.firstElementChild?.tagName.toLowerCase()).toBe("svg");
    expect(back.children[1]?.getAttribute("aria-hidden")).toBe("true");
  });

  it("keeps the chevron when it is all there is to see", () => {
    render(
      <BackLink href="/beskeder" iconOnly>
        <span className="sr-only">Beskeder</span>
      </BackLink>,
    );

    expect(screen.getByRole("link").firstElementChild?.tagName.toLowerCase()).toBe("svg");
  });

  it("leaves a cmd/ctrl-click alone, for a new tab", () => {
    recordRoute("/begivenheder");
    recordRoute("/begivenheder/7");
    render(<BackLink href="/begivenheder">Begivenheder</BackLink>);

    fireEvent.click(screen.getByRole("link", { name: "Tilbage til Begivenheder" }), { metaKey: true });
    expect(back).not.toHaveBeenCalled();
  });

  it("keeps its own look and adds the caller's classes", () => {
    render(<BackLink href="/x" className="mb-1">Op</BackLink>);

    const cls = screen.getByRole("link", { name: "Op" }).className;
    expect(cls).toContain("text-muted-foreground");
    expect(cls).toContain("mb-1");
  });

  it("passes the caller's click through", () => {
    const onClick = vi.fn();
    render(<BackLink href="/x" onClick={onClick}>Op</BackLink>);

    fireEvent.click(screen.getByRole("link", { name: "Op" }));
    expect(onClick).toHaveBeenCalledOnce();
  });

  /**
   * The placeholder is led by what the chip will be led by, so the label does
   * not move when the page loads (review of OSO-1315).
   */
  describe("its placeholder", () => {
    const lead = () => document.querySelector("span[aria-hidden]")?.firstElementChild?.tagName.toLowerCase();

    it("draws the chevron where the chip will step back", () => {
      recordRoute("/begivenheder");
      recordRoute("/begivenheder/7");
      render(<BackLinkPlaceholder href="/begivenheder">Begivenheder</BackLinkPlaceholder>);
      expect(lead()).toBe("svg");
    });

    it("draws none where the chip will be a link up", () => {
      recordRoute("/notifikationer");
      recordRoute("/begivenheder/7");
      render(<BackLinkPlaceholder href="/begivenheder">Begivenheder</BackLinkPlaceholder>);
      expect(document.querySelector("span[aria-hidden] svg")).toBeNull();
    });

    it("asks about the page a tapped link is on its way to, not the one still at the address", () => {
      // On /begivenheder, a tap on an event: its placeholder stands in while
      // the address is still the list, which is what will be behind the event.
      recordRoute("/begivenheder");
      window.history.replaceState(null, "", "/begivenheder");
      render(
        <OutletContext.Provider value={{ pending: "/begivenheder/7", register: () => () => {} }}>
          <BackLinkPlaceholder href="/begivenheder">Begivenheder</BackLinkPlaceholder>
        </OutletContext.Provider>,
      );
      expect(lead()).toBe("svg");
    });

    it("keeps the chevron while where it leads is not known", () => {
      render(<BackLinkPlaceholder><span className="w-40" /></BackLinkPlaceholder>);
      expect(lead()).toBe("svg");
    });
  });
});
