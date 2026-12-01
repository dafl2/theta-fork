import { describe, expect, it } from "vitest";
import { tabPeek } from "../tabPeek";

const seenAtEdge = (natural: number[], gap: number, view: number, extra: number) => {
  let x = 0;
  for (const w0 of natural) {
    const w = w0 + 2 * extra;
    if (x + w > view) return Math.max(0, (view - x) / w);
    x += w + gap;
  }
  return 1;
};

describe("tabPeek", () => {
  it("adds nothing when every tab fits", () => {
    expect(tabPeek([80, 90, 100], 4, 400)).toBe(0);
  });

  it("adds nothing when the edge already cuts a tab near its middle", () => {
    expect(tabPeek([100, 100, 100, 100], 4, 260)).toBe(0);
  });

  it("widens the tabs when the edge would fall in the gap between two", () => {
    const natural = [80, 80, 80, 80, 80];
    const view = 248; // three tabs and their gaps, exactly
    expect(seenAtEdge(natural, 4, view, 0)).toBe(0);
    const extra = tabPeek(natural, 4, view);
    expect(extra).toBeGreaterThan(0);
    expect(extra).toBeLessThanOrEqual(10);
    const seen = seenAtEdge(natural, 4, view, extra);
    expect(seen).toBeGreaterThanOrEqual(0.35);
    expect(seen).toBeLessThanOrEqual(0.65);
  });

  it("widens the tabs when the edge would only clip a sliver", () => {
    const natural = [90, 110, 95, 120, 80];
    const view = 90 + 4 + 110 + 4 + 95 + 4 + 6; // 6px of the fourth tab
    const extra = tabPeek(natural, 4, view);
    const seen = seenAtEdge(natural, 4, view, extra);
    expect(seen).toBeGreaterThanOrEqual(0.35);
    expect(seen).toBeLessThanOrEqual(0.65);
  });
});
