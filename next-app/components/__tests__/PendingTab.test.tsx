import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, fireEvent } from "@testing-library/react";
import { PendingTabProvider, usePendingTab, useTabRow } from "../PendingTab";
import { StepBackLink } from "../BackLink";
import { __resetRouteHistory, recordRoute } from "@/lib/routeHistory";

/**
 * A TAB ANSWERS THE TAP AT ONCE: marked current, and the page area shows
 * placeholders until the new address arrives.
 */

const route = vi.hoisted(() => ({ pathname: "/grupper/aaben" }));
const back = vi.hoisted(() => vi.fn());
// Back links step back with the browser's own `history.back()` (`BackLink`).
vi.spyOn(window.history, "back").mockImplementation(() => back());
vi.mock("next/navigation", () => ({
  usePathname: () => route.pathname,
  useRouter: () => ({ back, push: vi.fn() }),
}));
vi.mock("next/link", () => ({
  __esModule: true,
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>{children}</a>
  ),
}));

function Row() {
  const row = useTabRow();
  const pending = usePendingTab();
  return (
    <>
      {["/grupper/aaben", "/grupper/aaben/om"].map((href) => (
        <a
          key={href}
          href={href}
          data-current={row.current === href}
          onClick={(e) => {
            e.preventDefault();
            row.onTabClick(e, href);
          }}
        >
          {href}
        </a>
      ))}
      <p>{pending ? "venter" : "siden"}</p>
    </>
  );
}

beforeEach(() => {
  route.pathname = "/grupper/aaben";
  Element.prototype.scrollIntoView = vi.fn();
});

describe("a tab row", () => {
  it("marks the tapped tab and shows placeholders until its page arrives", () => {
    const view = render(
      <PendingTabProvider>
        <Row />
      </PendingTabProvider>,
    );
    fireEvent.click(screen.getByText("/grupper/aaben/om"));
    expect(screen.getByText("/grupper/aaben/om").getAttribute("data-current")).toBe("true");
    // The placeholder at once, from the tap.
    expect(screen.getByText("venter")).toBeTruthy();

    // The address arrives: the page is the router's again.
    route.pathname = "/grupper/aaben/om";
    view.rerender(
      <PendingTabProvider>
        <Row />
      </PendingTabProvider>,
    );
    expect(screen.getByText("siden")).toBeTruthy();
  });

  it("waits for nothing when the tab tapped is the page you are on", () => {
    render(
      <PendingTabProvider>
        <Row />
      </PendingTabProvider>,
    );
    fireEvent.click(screen.getByText("/grupper/aaben"));
    expect(screen.getByText("siden")).toBeTruthy();
  });
});

describe("a back link that steps back", () => {
  beforeEach(() => {
    __resetRouteHistory();
    back.mockClear();
  });

  const link = () => (
    <StepBackLink
      href="/grupper/aaben"
      stepsBackFrom={(before) => before.startsWith("/grupper/aaben") && !before.includes("/admin")}
    >
      Åben
    </StepBackLink>
  );

  it("steps back like the browser's button when you came from the group", () => {
    recordRoute("/grupper/aaben/medlemmer");
    recordRoute("/grupper/aaben/admin/anmodninger");
    window.history.pushState({}, "", "/grupper/aaben/admin/anmodninger");
    route.pathname = "/grupper/aaben/admin/anmodninger";
    render(link());
    fireEvent.click(screen.getByRole("link", { name: "Tilbage til Åben" }));
    expect(back).toHaveBeenCalledTimes(1);
  });

  it("is a plain link up when you arrived from somewhere else (no chevron, OSO-1315)", () => {
    recordRoute("/feed");
    recordRoute("/grupper/aaben/admin/anmodninger");
    window.history.pushState({}, "", "/grupper/aaben/admin/anmodninger");
    route.pathname = "/grupper/aaben/admin/anmodninger";
    render(link());
    fireEvent.click(screen.getByRole("link", { name: "Åben" }));
    expect(back).not.toHaveBeenCalled();
  });
});

describe("a tab on its way", () => {
  it("is nothing for a second, then the loader", async () => {
    vi.useFakeTimers();
    try {
      const { GroupTabLoading } = await import("../GroupTabLoading");
      render(<GroupTabLoading basePath="/grupper/aaben" href="/grupper/aaben/medier" />);
      expect(screen.queryByRole("status")).toBeNull();
      act(() => vi.advanceTimersByTime(1000));
      expect(screen.getByRole("status").textContent).toContain("Indlæser…");
    } finally {
      vi.useRealTimers();
    }
  });

  it("has an admin page's title at once", async () => {
    const { GroupTabLoading } = await import("../GroupTabLoading");
    render(<GroupTabLoading basePath="/grupper/aaben" href="/grupper/aaben/admin/statistik" adminTitle="Statistik" />);
    expect(screen.getByRole("heading", { name: "Statistik" })).toBeTruthy();
  });
});
