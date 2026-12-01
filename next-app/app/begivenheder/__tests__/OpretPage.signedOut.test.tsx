import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";

/**
 * OPRET BEGIVENHED SIGNED OUT (OSO-1267): the page asks for a login and comes
 * back with its query (a group, a bot's draft), instead of a loader for good.
 * In the page, not the middleware: a client-side navigation never reaches the
 * middleware's redirect, and that redirect keeps only the path.
 */

const session = vi.hoisted(() => ({ data: undefined as unknown }));
const nav = vi.hoisted(() => ({ query: "", replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(nav.query),
  useRouter: () => ({ replace: nav.replace, back: vi.fn() }),
}));
vi.mock("@/lib/hooks/useCurrentUser", () => ({ useMe: () => session }));
vi.mock("@/lib/hooks/useTitle", () => ({ useTitle: () => {} }));
vi.mock("@/components/EventComposer", () => ({
  EventComposer: () => <form aria-label="Opret begivenhed" />,
  EventComposerPagePlaceholder: () => <p>venter</p>,
  groupIdParam: (v: string | null) => (v ? Number(v) : undefined),
}));

const { default: OpretBegivenhedPage } = await import("../opret/page");

beforeEach(() => {
  nav.replace.mockClear();
  nav.query = "";
});

describe("Opret begivenhed: signed out", () => {
  it("goes to /login and back, with the group and the draft", () => {
    session.data = null;
    nav.query = "gruppe=4&titel=Fest i haven";
    render(<OpretBegivenhedPage />);
    expect(nav.replace).toHaveBeenCalledWith(`/login?redirect=${encodeURIComponent("/begivenheder/opret?gruppe=4&titel=Fest+i+haven")}`);
  });

  it("waits, and goes nowhere, while the session is still loading", () => {
    session.data = undefined;
    render(<OpretBegivenhedPage />);
    expect(screen.getByText("venter")).toBeTruthy();
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it("shows the form to someone signed in", () => {
    session.data = { id: 1 };
    render(<OpretBegivenhedPage />);
    expect(screen.getByRole("form", { name: "Opret begivenhed" })).toBeTruthy();
    expect(nav.replace).not.toHaveBeenCalled();
  });
});
