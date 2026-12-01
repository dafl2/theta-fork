import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import type { Group } from "@theta/api-client";
import { QuickSwitcher, openQuickSwitcher, resetQuickSwitcherForTests } from "../QuickSwitcher";
import { matchItems, groupItems, type SwitchItem } from "../quickSwitch";

/**
 * Ctrl/Cmd+K in channel mode (OSO-873): type, arrows, Enter — over the
 * groups and conversations the sidebar already loaded.
 */
const push = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }), usePathname: () => "/gruppe-kanal/g1" }));
vi.mock("@/lib/hooks/useCurrentUser", () => ({ useCurrentUser: () => ({ data: { id: 1 } }) }));

function group(id: number, name: string, parent?: { id: number; name: string }, unreadCount = 0): Group {
  return {
    id,
    slug: `g${id}`,
    name,
    isFavourite: false,
    unreadCount,
    parentGroup: parent ? { id: parent.id, slug: `g${parent.id}`, name: parent.name } : null,
  } as unknown as Group;
}
const groups = [group(1, "Haven"), group(2, "Kompost", { id: 1, name: "Haven" }), group(3, "Bestyrelsen", undefined, 4)];
vi.mock("@/lib/hooks/useMyGroups", () => ({ useMyGroups: () => ({ data: groups }) }));
const conversation = {
  id: 9,
  name: "Grillaften",
  participants: [{ isSelf: false, user: { id: 5, name: "Mette", avatar: { small: null } } }],
  unreadCount: 0,
};
vi.mock("@/lib/hooks/useConversations", () => ({
  useConversations: () => ({ data: { pages: [{ items: [conversation] }] } }),
}));

afterEach(() => {
  act(() => resetQuickSwitcherForTests());
  push.mockClear();
});

// A row's name (its first text), without the avatar's initial or the badge.
const nameOf = (o: HTMLElement) => o.querySelector("span.truncate")?.textContent;
const options = () => screen.getAllByRole("option").map(nameOf);
const input = () => screen.getByRole("combobox");

describe("QuickSwitcher", () => {
  it("opens on Ctrl+K and on Cmd+K, and closes on a second press", () => {
    render(<QuickSwitcher />);
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(input()).toHaveFocus();
    fireEvent.keyDown(window, { key: "k", ctrlKey: true });
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.keyDown(window, { key: "K", metaKey: true });
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("leaves Ctrl+Shift+K and a bare K alone", () => {
    render(<QuickSwitcher />);
    fireEvent.keyDown(window, { key: "k", ctrlKey: true, shiftKey: true });
    fireEvent.keyDown(window, { key: "k" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("lists the sidebar's groups, sub-groups after their parent, then conversations", () => {
    render(<QuickSwitcher />);
    act(() => openQuickSwitcher());
    expect(options()).toEqual(["Bestyrelsen", "Haven", "Kompost", "Grillaften"]);
  });

  it("filters as you type and opens the pick with Enter", () => {
    render(<QuickSwitcher />);
    act(() => openQuickSwitcher());
    fireEvent.change(input(), { target: { value: "grill" } });
    expect(options()).toEqual(["Grillaften"]);
    fireEvent.keyDown(input(), { key: "Enter" });
    expect(push).toHaveBeenCalledWith("/beskeder/9");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("moves with the arrow keys, wrapping at the ends", () => {
    render(<QuickSwitcher />);
    act(() => openQuickSwitcher());
    const selected = () => nameOf(screen.getByRole("option", { selected: true }));
    expect(selected()).toBe("Bestyrelsen");
    fireEvent.keyDown(input(), { key: "ArrowDown" });
    expect(selected()).toBe("Haven");
    expect(input()).toHaveAttribute("aria-activedescendant", screen.getByRole("option", { selected: true }).id);
    fireEvent.keyDown(input(), { key: "ArrowUp" });
    fireEvent.keyDown(input(), { key: "ArrowUp" });
    expect(selected()).toBe("Grillaften");
    fireEvent.keyDown(input(), { key: "Enter" });
    expect(push).toHaveBeenCalledWith("/beskeder/9");
  });

  it("says so when nothing matches, and Enter does nothing", () => {
    render(<QuickSwitcher />);
    act(() => openQuickSwitcher());
    fireEvent.change(input(), { target: { value: "zzz" } });
    expect(screen.queryAllByRole("option")).toHaveLength(0);
    expect(screen.getByText(/Ingen grupper eller samtaler/)).toBeInTheDocument();
    fireEvent.keyDown(input(), { key: "Enter" });
    expect(push).not.toHaveBeenCalled();
  });

  it("opens a row on click", () => {
    render(<QuickSwitcher />);
    act(() => openQuickSwitcher());
    fireEvent.click(screen.getByRole("option", { name: /Kompost/ }));
    expect(push).toHaveBeenCalledWith("/gruppe-kanal/g2");
  });
});

describe("matchItems", () => {
  const item = (label: string, context?: string): SwitchItem => ({
    key: label,
    kind: "group",
    label,
    context,
    href: `/${label}`,
    unread: 0,
  });
  const labels = (items: SwitchItem[]) => items.map((i) => i.label);

  it("ranks a name that starts with the query, then a word that does, then anywhere, then the parent", () => {
    const items = [item("Fælles grill"), item("Nygrillet"), item("Grillklubben"), item("Aftensmad", "Grillerne")];
    expect(labels(matchItems(items, "grill"))).toEqual(["Grillklubben", "Fælles grill", "Nygrillet", "Aftensmad"]);
  });

  it("ignores case and accents, and keeps the given order within a rank", () => {
    const items = [item("Café Østerbro"), item("cafe nord")];
    expect(labels(matchItems(items, "CAFE"))).toEqual(["Café Østerbro", "cafe nord"]);
    expect(labels(matchItems(items, "øster"))).toEqual(["Café Østerbro"]);
  });

  it("keeps everything for an empty query", () => {
    const items = [item("b"), item("a")];
    expect(labels(matchItems(items, "  "))).toEqual(["b", "a"]);
  });

  it("lists a sub-group whose parent you are not in under its own name", () => {
    expect(groupItems([group(4, "Kompost", { id: 99, name: "Byhaver" })]).map((i) => [i.label, i.context])).toEqual([
      ["Kompost", "Byhaver"],
    ]);
  });
});
