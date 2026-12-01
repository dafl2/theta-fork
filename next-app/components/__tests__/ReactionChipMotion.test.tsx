import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { ReactionChips } from "../ReactionChips";

vi.mock("@/lib/hooks/useSignedIn", () => ({ useSignedIn: () => true }));
vi.mock("@/lib/hooks/useWhoReacted", () => ({ useWhoReacted: () => ({ data: undefined }) }));

const pill = (emoji: string, count = 1, mine = false) => ({ emoji, count, url: null, mine });
const row = (counts: ReturnType<typeof pill>[]) => (
  <ReactionChips className="row" source={{ kind: "post", id: 1 }} counts={counts} onReact={vi.fn()} canReact />
);

/** OSO-1242: a pill is seen to arrive and to leave, but a row being drawn is not news. */
describe("ReactionChips motion", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("does not animate the pills there on the first render", () => {
    render(row([pill("👍")]));
    expect(screen.getByRole("button", { name: "👍 1" }).className).not.toContain("animate-pill-in");
  });

  it("grows in a pill that arrives later, including the first one", () => {
    const { rerender } = render(row([]));
    expect(document.querySelector(".row")).toBeNull();
    rerender(row([pill("👍", 1, true)]));
    expect(screen.getByRole("button", { name: "👍 1" }).className).toContain("animate-pill-in");
  });

  it("keeps a pill that went on its way out for a moment, out of reach, then drops it", () => {
    const { rerender } = render(row([pill("👍"), pill("🎉")]));
    rerender(row([pill("🎉")]));

    // Out of the accessibility tree and the tab order at once...
    expect(screen.queryByRole("button", { name: "👍 1" })).toBeNull();
    const leaving = document.querySelector(".animate-pill-out");
    expect(leaving?.querySelector("img")?.getAttribute("alt")).toBe("👍");
    expect(leaving?.getAttribute("aria-hidden")).toBe("true");
    // ...where it was, before 🎉.
    expect(document.querySelector(".row")?.firstElementChild).toBe(leaving);

    act(() => vi.advanceTimersByTime(140));
    expect(document.querySelector(".animate-pill-out")).toBeNull();
    rerender(row([]));
    act(() => vi.advanceTimersByTime(140));
    expect(document.querySelector(".row")).toBeNull();
  });
});
