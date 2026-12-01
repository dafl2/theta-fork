import { describe, it, expect, vi, afterEach } from "vitest";
import { PHONE } from "@/lib/hooks/useIsDesktop";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { ReactionChips } from "../ReactionChips";
import { DrawerHost } from "../ui/Drawer";
import { resetDrawer } from "@/lib/drawer";
import { DOUBLE_TAP_MS } from "@/lib/doubleTap";

const list = vi.hoisted(() => ({ asked: [] as (string | null)[], signedIn: true as boolean | undefined }));
vi.mock("@/lib/hooks/useSignedIn", () => ({ useSignedIn: () => list.signedIn }));
vi.mock("@/lib/hooks/useCurrentUser", () => ({
  useCurrentUser: () => ({ data: { id: 1, name: "Thea", avatar_template: null } }),
}));
vi.mock("@/lib/hooks/useWhoReacted", () => ({
  useWhoReacted: (_source: unknown, emoji: string | null) => {
    list.asked.push(emoji);
    const everyone = [
      { user: { id: 1, name: "Thea", avatar: { small: null } }, emoji: "👍", url: null },
      { user: { id: 2, name: "Anna Holm", avatar: { small: null } }, emoji: "👍", url: null },
      { user: { id: 3, name: "Bo Lund", avatar: { small: null } }, emoji: "😮", url: null },
    ];
    return { data: everyone.filter((r) => emoji === null || r.emoji === emoji), isPending: false, isError: false, hasNextPage: false };
  },
}));
vi.mock("@/components/EmojiReactionPicker", () => ({
  EmojiReactionPicker: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

function phone(matches: boolean) {
  vi.stubGlobal(
    "matchMedia",
    vi.fn((query: string) => ({
      matches: matches && query === PHONE,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  );
}

afterEach(() => {
  list.asked = [];
  list.signedIn = true;
  act(() => resetDrawer());
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const counts = [
  { emoji: "👍", count: 2, url: null, mine: true },
  { emoji: "😮", count: 1, url: null, mine: false },
];

/** A pointer's click: a count of one, as a mouse or a finger gives. */
const press = (el: Element) => fireEvent.click(el, { detail: 1 });

function draw(props: Partial<React.ComponentProps<typeof ReactionChips>> = {}) {
  const onReact = vi.fn();
  render(
    <>
      <ReactionChips source={{ kind: "post", id: 1 }} counts={counts} onReact={onReact} canReact {...props} />
      <DrawerHost />
    </>,
  );
  return onReact;
}

describe("ReactionChips: a click lists who reacted, a double click is yours", () => {
  it("on a computer, opens the card at once, and reacts to nothing", () => {
    vi.useFakeTimers();
    phone(false);
    const onReact = draw();
    press(screen.getByRole("button", { name: "😮 1" }));
    const card = screen.getByRole("dialog", { name: "Hvem reagerede med 😮" });
    expect(within(card).getByText("Bo Lund")).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(DOUBLE_TAP_MS));
    expect(onReact).not.toHaveBeenCalled();
  });

  it("on a computer, adds or takes back yours on a double click, with the card left open on it", () => {
    vi.useFakeTimers();
    phone(false);
    const onReact = draw();
    const pill = screen.getByRole("button", { name: "😮 1" });
    press(pill);
    fireEvent.pointerDown(pill);
    fireEvent.mouseDown(pill);
    press(pill);
    act(() => vi.advanceTimersByTime(DOUBLE_TAP_MS * 2));
    expect(onReact).toHaveBeenCalledTimes(1);
    expect(onReact).toHaveBeenCalledWith("😮", null);
    expect(screen.getByRole("dialog", { name: "Hvem reagerede med 😮" })).toBeInTheDocument();
  });

  it("on a phone, waits out the double-tap window before the drawer, and a double tap is yours alone", () => {
    vi.useFakeTimers();
    phone(true);
    const onReact = draw();
    const pill = screen.getByRole("button", { name: "😮 1" });
    press(pill);
    press(pill);
    act(() => vi.advanceTimersByTime(DOUBLE_TAP_MS * 2));
    expect(onReact).toHaveBeenCalledWith("😮", null);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens at once from the keyboard, which cannot double", () => {
    phone(false);
    draw();
    fireEvent.click(screen.getByRole("button", { name: "👍 2" }));
    expect(screen.getByRole("dialog", { name: "Hvem reagerede med 👍" })).toBeInTheDocument();
  });

  it("puts you first in the card, a button that takes yours back, and leaves you out of the names", () => {
    phone(false);
    const onReact = draw();
    fireEvent.click(screen.getByRole("button", { name: "👍 2" }));
    const card = screen.getByRole("dialog");
    const you = within(card).getByRole("button");
    expect(you).toHaveTextContent("DigFjern din reaktion");
    // Each other person's row opens their profile (OSO-1607).
    const anna = within(card).getByRole("link", { name: "Anna Holm" });
    expect(anna).toHaveAttribute("href", "/profil/2");
    expect(within(card).queryByText("Thea")).toBeNull();
    fireEvent.click(you);
    expect(onReact).toHaveBeenCalledWith("👍", null);
    // Following a row's link closes the card: it may outlive the page (the chat dock).
    fireEvent.click(anna);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("offers to add yours on a pill that is not", () => {
    phone(false);
    const onReact = draw();
    fireEvent.click(screen.getByRole("button", { name: "😮 1" }));
    const you = within(screen.getByRole("dialog")).getByRole("button");
    expect(you).toHaveAccessibleName(/^Tilføj\s*😮$/);
    fireEvent.click(you);
    expect(onReact).toHaveBeenCalledWith("😮", null);
  });

  it("closes the card on Escape, back on its pill", () => {
    phone(false);
    draw();
    const pill = screen.getByRole("button", { name: "👍 2" });
    fireEvent.click(pill);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(pill);
  });

  it("closes the card on a press on its own pill, and does not open it again", () => {
    vi.useFakeTimers();
    phone(false);
    draw();
    const pill = screen.getByRole("button", { name: "👍 2" });
    fireEvent.click(pill);
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    fireEvent.pointerDown(pill);
    fireEvent.mouseDown(pill);
    press(pill);
    act(() => vi.advanceTimersByTime(DOUBLE_TAP_MS));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("signed out, a press asks to join at once — from the keyboard too, never a dead Enter", () => {
    list.signedIn = false;
    phone(false);
    const onBlocked = vi.fn();
    draw({ canReact: false, onBlocked });
    fireEvent.click(screen.getByRole("button", { name: "😮 1" }));
    expect(onBlocked).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens the list, never toggles, while it is not yet known that the reader is signed in", () => {
    list.signedIn = undefined;
    phone(false);
    const onReact = draw();
    fireEvent.click(screen.getByRole("button", { name: "👍 2" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(onReact).not.toHaveBeenCalled();
  });

  it("moves focus on to what follows when the card's pill goes", () => {
    phone(false);
    const props = { source: { kind: "post" as const, id: 1 }, onReact: vi.fn(), canReact: true };
    const { rerender } = render(
      <>
        <ReactionChips {...props} counts={counts} />
        <button type="button">Reagér</button>
      </>,
    );
    fireEvent.click(screen.getByRole("button", { name: "😮 1" }));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    rerender(
      <>
        <ReactionChips {...props} counts={counts.filter((c) => c.emoji !== "😮")} />
        <button type="button">Reagér</button>
      </>,
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Reagér" }));
  });

  it("on a phone opens the drawer on the pill's tab, with a tab per emoji and no Alle", () => {
    phone(true);
    draw();
    fireEvent.click(screen.getByRole("button", { name: "😮 1" }));
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((t) => t.getAttribute("aria-label"))).toEqual(["👍 2", "😮 1"]);
    expect(tabs.map((t) => t.getAttribute("aria-selected"))).toEqual(["false", "true"]);
    fireEvent.click(tabs[0]);
    const panel = screen.getByRole("tabpanel");
    const [take, ...rest] = within(panel).getAllByRole("button");
    expect(take).toHaveAccessibleName(/^Dig\s*Fjern din reaktion\s*👍$/);
    expect(rest).toEqual([]);
    expect(within(panel).getByText("Anna Holm")).toBeInTheDocument();
  });

  // Thea, 2026-11-23: what the drawer opened with holds until it closes —
  // nothing moves under the finger while reactions are taken back.
  describe("while the drawer is open", () => {
    function openPhone(on: string) {
      phone(true);
      const onReact = vi.fn();
      const tree = (c: typeof counts) => (
        <>
          <ReactionChips source={{ kind: "post", id: 1 }} counts={c} onReact={onReact} canReact />
          <DrawerHost />
        </>
      );
      const view = render(tree(counts));
      fireEvent.click(screen.getByRole("button", { name: on }));
      return { onReact, update: (c: typeof counts) => view.rerender(tree(c)) };
    }

    it("keeps your taken-back row in its place, as its undo", () => {
      const { onReact, update } = openPhone("👍 2");
      fireEvent.click(screen.getAllByRole("tab")[0]);
      const panel = screen.getByRole("tabpanel");
      fireEvent.click(within(panel).getByRole("button", { name: /Fjern din reaktion/ }));
      expect(onReact).toHaveBeenCalledWith("👍", null);
      update([{ emoji: "👍", count: 1, url: null, mine: false }, counts[1]]);
      const [undo, ...rest] = within(screen.getByRole("tabpanel")).getAllByRole("button");
      expect(undo).toHaveAccessibleName(/^Tilføj\s*👍$/);
      expect(rest).toEqual([]);
    });

    it("keeps an emptied tab, chosen, at 0, and its order", () => {
      const { update } = openPhone("😮 1");
      update([{ emoji: "😮", count: 3, url: null, mine: false }, { emoji: "👍", count: 0, url: null, mine: false }].filter((c) => c.count > 0));
      let tabs = screen.getAllByRole("tab");
      expect(tabs.map((t) => t.getAttribute("aria-label") ?? t.textContent)).toEqual(["👍 0", "😮 3"]);
      update([counts[0]]);
      tabs = screen.getAllByRole("tab");
      expect(tabs[1]).toHaveAttribute("aria-selected", "true");
      expect(tabs[1]).toHaveAccessibleName("😮 0");
    });

    it("starts over from the pills the next time it opens", () => {
      const { update } = openPhone("😮 1");
      update([counts[0]]);
      fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
      act(() => resetDrawer());
      fireEvent.click(screen.getByRole("button", { name: "👍 2" }));
      expect(screen.getAllByRole("tab").map((t) => t.getAttribute("aria-label") ?? t.textContent)).toEqual(["👍 2"]);
    });
  });

  it("has no reaction to give a reader who may not react: the double click asks them to join", () => {
    vi.useFakeTimers();
    phone(false);
    const onBlocked = vi.fn();
    const onReact = draw({ canReact: false, onBlocked });
    const pill = screen.getByRole("button", { name: "😮 1" });
    press(pill);
    press(pill);
    expect(onBlocked).toHaveBeenCalledTimes(1);
    expect(onReact).not.toHaveBeenCalled();
  });
});
