import { describe, expect, it } from "vitest";
import {
  CELLS,
  MELT_SECONDS,
  PALETTE,
  SIZE,
  STICK_AT,
  bounds,
  cellAt,
  emptyBoard,
  index,
  iron,
  ironCells,
  isEmpty,
  parseDraft,
  place,
  remove,
  serializeDraft,
} from "../board";

const RED = 4;
const BLUE = 10;

describe("the pegboard", () => {
  it("is 16 × 16 and starts empty", () => {
    const b = emptyBoard();
    expect(b.beads).toHaveLength(256);
    expect(isEmpty(b)).toBe(true);
  });

  it("finds the peg under a point, and nothing off the board", () => {
    expect(cellAt(0.2, 0.9)).toBe(0);
    expect(cellAt(15.99, 15.99)).toBe(CELLS - 1);
    expect(cellAt(3.5, 2.1)).toBe(index(2, 3));
    expect(cellAt(-0.1, 4)).toBeNull();
    expect(cellAt(4, SIZE)).toBeNull();
  });
});

describe("placing and picking off beads", () => {
  it("places, recolours and removes, leaving the old board alone", () => {
    const a = emptyBoard();
    const b = place(a, [5, 6], RED);
    expect(a.beads[5]).toBeNull();
    expect(b.beads[5]).toBe(RED);
    const c = place(b, [5], BLUE);
    expect(c.beads[5]).toBe(BLUE);
    expect(remove(c, [5, 6]).beads.every((x) => x === null)).toBe(true);
  });

  // The editor reads "same board back" as "nothing to undo".
  it("hands back the same board when nothing changed", () => {
    const b = place(emptyBoard(), [5], RED);
    expect(place(b, [5], RED)).toBe(b);
    expect(remove(b, [6])).toBe(b);
  });

  it("gives a recoloured bead a fresh, unmelted start", () => {
    let b = place(emptyBoard(), [5], RED);
    b = iron(b, [5], MELT_SECONDS / 2, true).board;
    expect(b.melt[5]).toBeGreaterThan(0);
    b = place(b, [5], BLUE);
    expect(b.melt[5]).toBe(0);
  });
});

describe("the iron", () => {
  it("covers 4 × 4 pegs around where it stands, clipped at the edge", () => {
    const cells = ironCells(8, 8);
    expect(cells).toHaveLength(16);
    expect(cells).toContain(index(6, 6));
    expect(cells).toContain(index(9, 9));
    expect(cells).not.toContain(index(10, 10));
    // Centred on a peg, as the keyboard's iron always is: still 4 × 4, not 5 × 5.
    expect(ironCells(8.5, 8.5)).toHaveLength(16);
    expect(ironCells(8.5, 8.5)).toContain(index(7, 7));
    expect(ironCells(8.5, 8.5)).not.toContain(index(10, 10));
    expect(ironCells(0.2, 0.2).length).toBeLessThan(16);
    expect(ironCells(0.2, 0.2)).toContain(0);
  });

  it("melts gradually, and a bead is flat after MELT_SECONDS", () => {
    let b = place(emptyBoard(), [index(8, 8)], RED);
    b = iron(b, ironCells(8.5, 8.5), MELT_SECONDS / 4, true).board;
    expect(b.melt[index(8, 8)]).toBeCloseTo(0.25);
    b = iron(b, ironCells(8.5, 8.5), MELT_SECONDS, true).board;
    expect(b.melt[index(8, 8)]).toBe(1);
  });

  it("leaves empty pegs and a fully melted board as they are", () => {
    const empty = emptyBoard();
    expect(iron(empty, ironCells(8, 8), 1, true).board).toBe(empty);
    const flat = iron(place(empty, [0], RED), [0], MELT_SECONDS, true).board;
    expect(iron(flat, [0], 1, true).board).toBe(flat);
  });

  // No baking paper: the beads stick to the iron and come off the board.
  it("pulls beads off the board without baking paper", () => {
    const b = place(emptyBoard(), [index(8, 8), index(8, 9)], RED);
    const soft = iron(b, ironCells(8.5, 8.5), (STICK_AT / 2) * MELT_SECONDS, false);
    expect(soft.lifted).toBe(0);
    expect(soft.board.beads[index(8, 8)]).toBe(RED);
    const stuck = iron(soft.board, ironCells(8.5, 8.5), STICK_AT * MELT_SECONDS, false);
    expect(stuck.lifted).toBe(2);
    expect(isEmpty(stuck.board)).toBe(true);
  });

  it("pulls off beads that were already ironed flat, too", () => {
    const flat = iron(place(emptyBoard(), [0], RED), [0], MELT_SECONDS, true).board;
    const r = iron(flat, [0], 0.05, false);
    expect(r.lifted).toBe(1);
    expect(isEmpty(r.board)).toBe(true);
  });
});

describe("bounds", () => {
  it("is the beads' bounding box, or null when there are none", () => {
    expect(bounds(emptyBoard())).toBeNull();
    const b = place(emptyBoard(), [index(2, 3), index(7, 5)], RED);
    expect(bounds(b)).toEqual({ top: 2, left: 3, bottom: 7, right: 5 });
  });
});

describe("the draft", () => {
  it("round-trips a board", () => {
    let b = place(emptyBoard(), [1, 2, 3], RED);
    b = iron(b, [1], MELT_SECONDS / 3, true).board;
    const back = parseDraft(serializeDraft(b))!;
    expect(back.beads).toEqual(b.beads);
    expect(back.melt[1]).toBeCloseTo(1 / 3, 2);
  });

  it("is nothing when storage holds nothing, an empty board, or junk", () => {
    expect(parseDraft(null)).toBeNull();
    expect(parseDraft("")).toBeNull();
    expect(parseDraft("{")).toBeNull();
    expect(parseDraft(serializeDraft(emptyBoard()))).toBeNull();
    expect(parseDraft(JSON.stringify({ beads: [1, 2], melt: [0, 0] }))).toBeNull();
    const beads = new Array(CELLS).fill(null);
    const melt = new Array(CELLS).fill(0);
    expect(parseDraft(JSON.stringify({ beads: beads.map((_, i) => (i === 0 ? PALETTE.length : null)), melt }))).toBeNull();
    expect(parseDraft(JSON.stringify({ beads: beads.map((_, i) => (i === 0 ? 1 : null)), melt: melt.map((_, i) => (i === 0 ? 2 : 0)) }))).toBeNull();
  });

  it("does not keep melt on an empty peg", () => {
    const beads = new Array(CELLS).fill(null);
    beads[0] = RED;
    const melt = new Array(CELLS).fill(0.5);
    expect(parseDraft(JSON.stringify({ beads, melt }))!.melt[1]).toBe(0);
  });
});
