import { describe, it, expect } from "vitest";
import { computeVisibility, gapCounts, revealBatch, withGuaranteed, type Gap } from "../commentVisibility";

const ids = (n: number) => Array.from({ length: n }, (_, i) => i + 1);
const EMPTY = new Set<number>();

describe("computeVisibility — comments (defaultCount 3, no context)", () => {
  it("shows the first 3 by position and hides the rest behind one trailing gap", () => {
    const { visibleIds, segments } = computeVisibility(ids(7), EMPTY, 3, 0, EMPTY);
    expect(visibleIds).toEqual(new Set([1, 2, 3]));
    expect(segments).toEqual([
      { kind: "item", id: 1 },
      { kind: "item", id: 2 },
      { kind: "item", id: 3 },
      { kind: "gap", gap: { beforeId: 3, afterId: null, hiddenIds: [4, 5, 6, 7] } },
    ]);
  });

  it("guarantees an unread item visible even past the default cutoff", () => {
    const { visibleIds } = computeVisibility(ids(10), new Set([8]), 3, 0, EMPTY);
    expect(visibleIds.has(8)).toBe(true);
  });

  it("splits a two-sided gap between the default-3 and an unread item further down", () => {
    const { segments } = computeVisibility(ids(10), new Set([8]), 3, 0, EMPTY);
    const gapSeg = segments.find((s) => s.kind === "gap")!;
    expect(gapSeg.gap).toEqual({ beforeId: 3, afterId: 8, hiddenIds: [4, 5, 6, 7] });
  });

  it("has no gap at all once revealed ids cover everything", () => {
    const { segments } = computeVisibility(ids(5), EMPTY, 3, 0, new Set([4, 5]));
    expect(segments.every((s) => s.kind === "item")).toBe(true);
  });
});

describe("computeVisibility — replies (defaultCount 0, contextBefore 3)", () => {
  it("shows nothing by default", () => {
    const { visibleIds } = computeVisibility(ids(5), EMPTY, 0, 3, EMPTY);
    expect(visibleIds.size).toBe(0);
  });

  it("brings the 3 replies immediately before an unread one along as context", () => {
    const { visibleIds } = computeVisibility(ids(10), new Set([6]), 0, 3, EMPTY);
    expect(visibleIds).toEqual(new Set([3, 4, 5, 6]));
  });

  it("clamps context at the start of the list rather than going negative", () => {
    const { visibleIds } = computeVisibility(ids(10), new Set([2]), 0, 3, EMPTY);
    expect(visibleIds).toEqual(new Set([1, 2]));
  });

  it("produces a leading gap (beforeId null) when context doesn't reach the start", () => {
    const { segments } = computeVisibility(ids(10), new Set([6]), 0, 3, EMPTY);
    const leading = segments.find((s) => s.kind === "gap")!;
    expect(leading.gap).toEqual({ beforeId: null, afterId: 3, hiddenIds: [1, 2] });
  });
});

describe("revealBatch", () => {
  it("grows from both edges at once on a two-sided gap wider than 6", () => {
    const gap: Gap = { beforeId: 3, afterId: 13, hiddenIds: [4, 5, 6, 7, 8, 9, 10, 11, 12] };
    expect(revealBatch(gap)).toEqual([4, 5, 6, 10, 11, 12]);
  });

  it("reveals everything between two edges once 3 from each would leave fewer than 3", () => {
    const gap: Gap = { beforeId: 3, afterId: 12, hiddenIds: [4, 5, 6, 7, 8, 9, 10, 11] };
    expect(revealBatch(gap)).toEqual([4, 5, 6, 7, 8, 9, 10, 11]);
  });

  it("grows down from the top edge on a trailing (afterId null) gap", () => {
    const gap: Gap = { beforeId: 3, afterId: null, hiddenIds: [4, 5, 6, 7, 8, 9] };
    expect(revealBatch(gap)).toEqual([4, 5, 6]);
  });

  it("grows up toward the bottom edge on a leading (beforeId null) gap", () => {
    const gap: Gap = { beforeId: null, afterId: 7, hiddenIds: [1, 2, 3, 4, 5, 6] };
    expect(revealBatch(gap)).toEqual([4, 5, 6]);
  });

  it("8 hidden replies: 3, then all 5 — never leaves 1 or 2 behind", () => {
    const first: Gap = { beforeId: null, afterId: null, hiddenIds: [1, 2, 3, 4, 5, 6, 7, 8] };
    expect(revealBatch(first)).toEqual([1, 2, 3]);
    const second: Gap = { beforeId: 3, afterId: null, hiddenIds: [4, 5, 6, 7, 8] };
    expect(revealBatch(second)).toEqual([4, 5, 6, 7, 8]);
  });
});

describe("withGuaranteed", () => {
  it("returns unreadIds unchanged when there's no target and no own ids", () => {
    const unread = new Set([1, 2]);
    expect(withGuaranteed(unread, EMPTY, EMPTY)).toBe(unread);
  });

  it("adds the deep-link target", () => {
    expect(withGuaranteed(new Set([1]), new Set([9]), EMPTY)).toEqual(new Set([1, 9]));
  });

  it("adds every own id", () => {
    expect(withGuaranteed(new Set([1]), EMPTY, new Set([5, 6]))).toEqual(new Set([1, 5, 6]));
  });

  it("combines the deep-link target and own ids without dropping unreadIds", () => {
    expect(withGuaranteed(new Set([1]), new Set([9]), new Set([5]))).toEqual(new Set([1, 9, 5]));
  });

  it("adds every id from the extra (comment-level, guaranteed-by-reply) set", () => {
    expect(withGuaranteed(new Set([1]), EMPTY, EMPTY, new Set([7, 8]))).toEqual(
      new Set([1, 7, 8]),
    );
  });

  it("combines all four sources", () => {
    expect(withGuaranteed(new Set([1]), new Set([9]), new Set([5]), new Set([7]))).toEqual(
      new Set([1, 9, 5, 7]),
    );
  });

  it("stays unchanged (by reference) when extra is also empty", () => {
    const unread = new Set([1, 2]);
    expect(withGuaranteed(unread, EMPTY, EMPTY, EMPTY)).toBe(unread);
  });
});

describe("gapCounts", () => {
  // 1..8 known locally; 1 and 5 visible → gaps [2,3,4] and [6,7,8].
  const twoGaps = () => computeVisibility(ids(8), new Set([5]), 1, 0, EMPTY).segments;

  it("uses each gap's own count when nothing is unknown", () => {
    expect(gapCounts(twoGaps(), 8, 8).counts).toEqual([null, 3, null, 3]);
    expect(gapCounts(twoGaps(), undefined, 8).counts).toEqual([null, 3, null, 3]);
  });

  it("shows a gap of fewer than 3 instead of a button for it", () => {
    // 1..6, 1 and 4 visible → [2,3] and [5,6]: both too small for a button.
    const small = computeVisibility(ids(6), new Set([4]), 1, 0, EMPTY).segments;
    const { segments, counts } = gapCounts(small, 6, 6);
    expect(segments).toEqual(ids(6).map((id) => ({ kind: "item", id })));
    expect(counts).toEqual(Array(6).fill(null));
  });

  it("shows every comment under 6 (3 by default + fewer than 3 left)", () => {
    const five = computeVisibility(ids(5), EMPTY, 3, 0, EMPTY).segments;
    expect(gapCounts(five, 5, 5).segments.every((seg) => seg.kind === "item")).toBe(true);
    const six = computeVisibility(ids(6), EMPTY, 3, 0, EMPTY).segments;
    expect(gapCounts(six, 6, 6).counts).toEqual([null, null, null, 3]);
  });

  it("shows 1–2 replies, and folds 3 or more", () => {
    const two = computeVisibility(ids(2), EMPTY, 0, 3, EMPTY).segments;
    expect(gapCounts(two, 2, null).segments).toEqual([{ kind: "item", id: 1 }, { kind: "item", id: 2 }]);
    const three = computeVisibility(ids(3), EMPTY, 0, 3, EMPTY).segments;
    expect(gapCounts(three, 3, null).counts).toEqual([3]);
  });

  it("leaves a small gap whose rows aren't loaded yet unnumbered, so the thread is fetched", () => {
    // 3 of 5 known: the 2 missing make a small trailing gap with no rows here.
    const three = computeVisibility(ids(3), EMPTY, 3, 0, EMPTY).segments;
    const { segments, counts } = gapCounts(three, 5, 3);
    expect(segments.at(-1)?.kind).toBe("gap");
    expect(counts.at(-1)).toBeNull();
  });

  it("puts every unknown row in the only gap there is", () => {
    const one = computeVisibility(ids(4), EMPTY, 1, 0, EMPTY).segments; // 1 | [2,3,4]
    expect(gapCounts(one, 10, 4).counts).toEqual([null, 9]);
  });

  it("adds a trailing gap to hold unknown rows when there is none", () => {
    const none = computeVisibility(ids(3), EMPTY, 3, 0, EMPTY).segments;
    const { segments, counts } = gapCounts(none, 14, 3);
    expect(segments.at(-1)).toEqual({ kind: "gap", gap: { beforeId: 3, afterId: null, hiddenIds: [] } });
    expect(counts.at(-1)).toBe(11);
  });

  it("shows no number anywhere when unknown rows could be in more than one gap", () => {
    expect(gapCounts(twoGaps(), 9, 6).counts).toEqual([null, null, null, null]);
  });
});
