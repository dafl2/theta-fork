import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { ReactionChips } from "../ReactionChips";

vi.mock("@/lib/hooks/useSignedIn", () => ({ useSignedIn: () => true }));
vi.mock("@/lib/hooks/useWhoReacted", () => ({ useWhoReacted: () => ({ data: undefined }) }));
vi.mock("@/components/EmojiReactionPicker", () => ({
  EmojiReactionPicker: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

/**
 * jsdom lays nothing out: here three shown children fit a line (30px apart),
 * the way a narrow row would wrap them.
 */
const PER_LINE = 3;
let restore: (() => void) | undefined;
beforeAll(() => {
  const top = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetTop");
  const height = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight");
  Object.defineProperty(HTMLElement.prototype, "offsetTop", {
    configurable: true,
    get(this: HTMLElement) {
      const shown = [...(this.parentElement?.children ?? [])].filter((c) => !(c as HTMLElement).hidden);
      const i = shown.indexOf(this);
      return i < 0 ? 0 : Math.floor(i / PER_LINE) * 30;
    },
  });
  Object.defineProperty(HTMLElement.prototype, "offsetHeight", { configurable: true, get: () => 24 });
  restore = () => {
    if (top) Object.defineProperty(HTMLElement.prototype, "offsetTop", top);
    if (height) Object.defineProperty(HTMLElement.prototype, "offsetHeight", height);
  };
});
afterAll(() => restore?.());

const counts = [
  { emoji: "👍", count: 1, url: null, mine: false },
  { emoji: "😮", count: 5, url: null, mine: false },
  { emoji: "🎉", count: 2, url: null, mine: false },
  { emoji: "❤️", count: 1, url: null, mine: true },
  { emoji: "🔥", count: 3, url: null, mine: false },
  { emoji: "😂", count: 4, url: null, mine: false },
  { emoji: "💯", count: 1, url: null, mine: false },
];

const shownPills = () =>
  screen.queryAllByRole("button").filter((b) => !b.hidden && !/flere|mere/.test(b.getAttribute("aria-label") ?? ""));

/**
 * NOT ENDLESS (Thea, 2026-11-23): past its lines a row keeps yours and the
 * most used, in their places, and ends in "Vis flere", which lets in as many
 * lines again per press.
 */
describe("ReactionChips rows", () => {
  it("keeps yours and the most used, and lets the rest in four lines at a time", () => {
    render(<ReactionChips className="flex" rows={1} source={{ kind: "post", id: 1 }} counts={counts} onReact={vi.fn()} canReact />);

    // One line: two pills and "Vis flere". Yours (❤️) and the most used (😮), in the row's order.
    expect(shownPills().map((b) => b.getAttribute("aria-label"))).toEqual(["😮 5", "❤️ 1"]);
    const more = screen.getByRole("button", { name: "Vis 5 flere reaktioner" });
    expect(more).toHaveTextContent("Vis flere");
    expect(more.className).not.toContain("rounded-full");

    // Four lines more: all of them, no "Vis flere", and focus on the first that came in.
    fireEvent.click(more);
    expect(shownPills()).toHaveLength(7);
    expect(document.activeElement).toHaveAttribute("aria-label", "👍 1");
    expect(screen.queryByRole("button", { name: /flere|mere/ })).toBeNull();
  });

  it("cuts nothing where the pills fit", () => {
    render(<ReactionChips className="flex" rows={3} source={{ kind: "post", id: 1 }} counts={counts} onReact={vi.fn()} canReact />);
    expect(shownPills()).toHaveLength(7);
    expect(screen.queryByRole("button", { name: /flere|mere/ })).toBeNull();
  });
});
