import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { MessengerLayout } from "../MessengerLayout";

// A chat's "Anmeld" and "Om samtalen" go to their pages on a phone through
// the router (OSO-1532); here there is no app router to ask.
vi.mock("next/navigation", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/navigation")>()),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), forward: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
}));

/**
 * OSO-1280: Beskeder's name search and Alle / Ulæste. Both are the server's
 * filters (`?q=`, `?unreadOnly=true`), so what this pins is what the page
 * asks for, and what it says back about the answer.
 */

const listed = vi.fn();
let rows: { id: number }[] = [];
let failing = false;

vi.mock("@/lib/hooks/useConversations", () => ({
  conversationsKey: ["v1", "conversations"],
  useConversations: (options: unknown) => {
    listed(options);
    return {
      data: { pages: [{ items: rows }] },
      isLoading: false,
      isError: failing,
      hasNextPage: false,
      fetchNextPage: vi.fn(),
      isFetchingNextPage: false,
    };
  },
}));
vi.mock("../ConversationRow", () => ({
  ConversationRow: ({ conversation }: { conversation: { id: number } }) => <div>Samtale {conversation.id}</div>,
}));
vi.mock("../BlockedUsers", () => ({ BlockedUsers: () => null }));
vi.mock("next/link", () => ({
  default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a>,
}));

beforeEach(() => {
  vi.useFakeTimers();
  listed.mockClear();
  rows = [];
  failing = false;
});
afterEach(() => vi.useRealTimers());

describe("Beskeder's search and Alle / Ulæste (OSO-1280)", () => {
  it("searches names on the server once the typing stops, and says when nothing matches", () => {
    render(<MessengerLayout />);
    const field = screen.getByRole("searchbox", { name: "Søg efter person eller samtale" });

    fireEvent.change(field, { target: { value: " bo" } });
    expect(listed).toHaveBeenLastCalledWith({ enabled: true, unreadOnly: false, search: "" });
    act(() => vi.advanceTimersByTime(300));
    expect(listed).toHaveBeenLastCalledWith({ enabled: true, unreadOnly: false, search: "bo" });

    expect(screen.getByRole("status").textContent).toBe("Ingen samtaler matcher");
    expect(screen.getAllByText("Ingen samtaler matcher")).toHaveLength(2);
  });

  it("offers Alle / Ulæste even with nothing unread, so the list never moves down", () => {
    rows = [{ id: 1 }];
    render(<MessengerLayout />);
    const group = screen.getByRole("group", { name: "Vis samtaler" });
    expect(within(group).getByRole("button", { name: "Alle" }).getAttribute("aria-pressed")).toBe("true");
    expect(within(group).getByRole("button", { name: "Ulæste" }).getAttribute("aria-pressed")).toBe("false");
    // Nothing filtered, nothing to read out.
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it("Ulæste asks for the unread ones alone, Alle for all again, and it reads out what it found", () => {
    rows = [{ id: 1 }, { id: 2 }];
    const { rerender } = render(<MessengerLayout />);
    const unread = screen.getByRole("button", { name: "Ulæste" });
    fireEvent.click(unread);
    expect(unread.getAttribute("aria-pressed")).toBe("true");
    expect(listed).toHaveBeenLastCalledWith({ enabled: true, unreadOnly: true, search: "" });
    expect(screen.getByRole("status").textContent).toBe("2 samtaler");

    // Said once, as the filter settles: a further page or a poll does not say it again.
    rows = [...rows, { id: 3 }];
    rerender(<MessengerLayout />);
    expect(screen.getAllByText(/^Samtale /)).toHaveLength(3);
    expect(screen.getByRole("status").textContent).toBe("2 samtaler");
    // Nor after a failed read recovers.
    failing = true;
    rerender(<MessengerLayout />);
    failing = false;
    rerender(<MessengerLayout />);
    expect(screen.getByRole("status").textContent).toBe("2 samtaler");

    fireEvent.click(screen.getByRole("button", { name: "Alle" }));
    expect(listed).toHaveBeenLastCalledWith({ enabled: true, unreadOnly: false, search: "" });
  });

  it("says there is nothing unread, under the filter", () => {
    render(<MessengerLayout />);
    fireEvent.click(screen.getByRole("button", { name: "Ulæste" }));
    expect(screen.getByRole("status").textContent).toBe("Ingen ulæste beskeder");
  });
});
