import { describe, expect, it } from "vitest";
import { MELT_SECONDS, emptyBoard, index, iron, place } from "../board";
import { cropBox, draw, shadeHex, toSvg } from "../render";

const RED = 4;
const BLUE = 10;
const flat = (b: ReturnType<typeof emptyBoard>) => iron(b, b.beads.map((_, i) => i), MELT_SECONDS, true).board;

describe("drawing the beads", () => {
  it("draws one disc and one hole per bead", () => {
    const d = draw(place(emptyBoard(), [0, 1, 17], RED));
    expect(d.shapes.filter((s) => s.kind === "disc")).toHaveLength(3);
    expect(d.holes).toHaveLength(3);
    expect(d.colours).toEqual([RED]);
  });

  // Loose beads only touch; ironed neighbours fuse.
  it("joins neighbours only once both have melted", () => {
    const loose = place(emptyBoard(), [index(4, 4), index(4, 5), index(5, 4)], RED);
    expect(draw(loose).shapes.some((s) => s.kind === "neck")).toBe(false);
    const necks = draw(flat(loose)).shapes.filter((s) => s.kind === "neck");
    // right and down from (4,4), each in two halves
    expect(necks).toHaveLength(4);
  });

  it("splits a neck between two colours down the middle", () => {
    const b = flat(place(place(emptyBoard(), [index(4, 4)], RED), [index(4, 5)], BLUE));
    const necks = draw(b).shapes.filter((s) => s.kind === "neck");
    expect(necks.map((s) => s.colour).sort()).toEqual([RED, BLUE].sort());
  });

  it("shrinks the hole and spreads the bead as it melts", () => {
    const loose = place(emptyBoard(), [0], RED);
    const a = draw(loose);
    const z = draw(flat(loose));
    expect(z.holes[0].r).toBeLessThan(a.holes[0].r);
    expect(z.holes[0].r).toBeGreaterThan(0);
    const disc = (d: typeof a) => d.shapes.find((s) => s.kind === "disc")!;
    expect((disc(z) as { r: number }).r).toBeGreaterThan(0.5);
    expect((disc(a) as { r: number }).r).toBeLessThan(0.5);
  });
});

describe("the emoji file", () => {
  it("is nothing for an empty board", () => {
    expect(toSvg(emptyBoard(), 128)).toBeNull();
    expect(cropBox(emptyBoard())).toBeNull();
  });

  // A small motif fills the emoji instead of sitting in a corner of the board.
  it("is cropped to the beads, square, centred on them", () => {
    const b = place(emptyBoard(), [index(10, 10), index(10, 11), index(10, 12)], RED);
    const box = cropBox(b)!;
    expect(box.size).toBeGreaterThan(3);
    expect(box.size).toBeLessThan(3.3);
    expect(box.x + box.size / 2).toBeCloseTo(11.5);
    expect(box.y + box.size / 2).toBeCloseTo(10.5);
    const svg = toSvg(b, 128)!;
    expect(svg).toMatch(/^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" width="128" height="128" viewBox=/);
    expect(svg).toContain('id="g4"');
  });

  // A melted bead spreads past its peg; at the board's edge that spill is
  // part of the picture, as it is on screen.
  it("keeps melted beads at the edge round in the file", () => {
    const svg = toSvg(flat(place(emptyBoard(), [0], RED)), 128)!;
    expect(svg).toMatch(/<mask id="holes" maskUnits="userSpaceOnUse" x="-1" y="-1" width="18" height="18">/);
    expect(cropBox(flat(place(emptyBoard(), [0], RED)))!.x).toBeLessThan(-0.05);
  });
});

describe("shadeHex", () => {
  it("moves a colour toward white or black", () => {
    expect(shadeHex("#808080", 1)).toBe("#ffffff");
    expect(shadeHex("#808080", -1)).toBe("#000000");
    expect(shadeHex("#808080", 0)).toBe("#808080");
  });
});
