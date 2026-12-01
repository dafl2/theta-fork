import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { ChannelSidebar } from "../ChannelSidebar";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => nav.pathname,
}));
const nav = vi.hoisted(() => ({ pathname: "/gruppe-kanal/haven" }));
let me: { id: number } | undefined = { id: 1 };
vi.mock("@/lib/hooks/useCurrentUser", () => ({ useCurrentUser: () => ({ data: me }) }));
const mine = vi.hoisted(() => ({ data: [] as unknown[] | undefined }));
vi.mock("@/lib/hooks/useMyGroups", () => ({ useMyGroups: () => ({ data: mine.data, isLoading: !mine.data }) }));
const convs = vi.hoisted(() => ({ data: undefined as unknown }));
vi.mock("@/lib/hooks/useConversations", () => ({ useConversations: () => ({ data: convs.data }) }));
const feedback = vi.hoisted(() => ({ available: true, open: vi.fn() }));
const switcher = vi.hoisted(() => ({ open: vi.fn() }));
vi.mock("../QuickSwitcher", () => ({ openQuickSwitcher: switcher.open, switcherShortcut: () => "Ctrl K" }));
vi.mock("@/components/FeedbackButton", () => ({
  FEEDBACK_GLYPH: null,
  useFeedback: () => ({ openFeedback: feedback.open, feedbackAvailable: feedback.available }),
}));

describe("ChannelSidebar — Hop til", () => {
  // The Ctrl/Cmd+K switcher's way in for a reader who does not know the keys.
  it("opens the switcher, and names the shortcut", () => {
    me = { id: 1 };
    render(<ChannelSidebar />);
    const button = screen.getByRole("button", { name: /Hop til/ });
    expect(button).toHaveTextContent("Ctrl K");
    fireEvent.click(button);
    expect(switcher.open).toHaveBeenCalled();
  });
});

describe("ChannelSidebar — Beskeder", () => {
  it("offers a new conversation next to the list, like Opret gruppe", () => {
    me = { id: 1 };
    render(<ChannelSidebar />);
    expect(screen.getByRole("link", { name: /Ny besked|New message/ })).toHaveAttribute("href", "/beskeder/ny");
  });

  it("offers none to a visitor who is not signed in", () => {
    me = undefined;
    render(<ChannelSidebar />);
    expect(screen.queryByRole("link", { name: /Ny besked|New message/ })).toBeNull();
  });
});

// Opened by a link or a reload, the open conversation can sit below a short
// window's fold; it is scrolled into view once, not on every poll.
describe("ChannelSidebar — the open entry", () => {
  const page = (unreadCount: number) => ({
    pages: [{ items: [{ id: 7, name: "Havesnak", participants: [], avatar: { small: "/c.png", medium: "/c.png", large: "/c.png" }, unreadCount }] }],
  });

  it("scrolls the open conversation into view once both lists are in, not again when they refresh", () => {
    me = { id: 1 };
    nav.pathname = "/beskeder/7";
    convs.data = undefined;
    mine.data = undefined;
    const scrollIntoView = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(() => {});
    const { rerender } = render(<ChannelSidebar />);
    convs.data = page(0);
    rerender(<ChannelSidebar />);
    // The groups above it are still loading, so it is not where it will be.
    expect(scrollIntoView).not.toHaveBeenCalled();
    mine.data = [];
    rerender(<ChannelSidebar />);
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    expect(scrollIntoView.mock.instances[0]).toBe(screen.getByRole("link", { name: /Havesnak/ }));
    convs.data = page(2);
    rerender(<ChannelSidebar />);
    expect(scrollIntoView).toHaveBeenCalledTimes(1);
    scrollIntoView.mockRestore();
    nav.pathname = "/gruppe-kanal/haven";
    convs.data = undefined;
    mine.data = [];
  });
});
