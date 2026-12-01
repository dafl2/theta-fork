/**
 * THE PERLEPLADE (OSO-1413): a 16 × 16 pegboard, the beads on it, and how far
 * each one has melted under the iron.
 *
 * Dependency-free on purpose, like `lib/emoji/categories.ts`: the app imports
 * this file from the web app (mobile/metro.config.js watches `next-app/lib`),
 * so the board behaves the same on both. No DOM, no React, no i18n. The colour
 * NAMES live in the message files; this file only knows their order.
 *
 * Every operation returns a new board and leaves its argument alone, because
 * the editor keeps old boards on its undo stack.
 */

/** Pegs across and down. A real Hama square board has 29; at 16–28px an emoji has no room for that. */
export const SIZE = 16;
export const CELLS = SIZE * SIZE;

/**
 * A tub of beads: the colours you can pick, in the order the palette shows
 * them. Hama-like, without the brand. The key names the colour in the message
 * files (`cPerler`); a draft stores the INDEX, so append new colours rather
 * than inserting them, or saved drafts change colour.
 */
export const PALETTE = [
  { key: "white", hex: "#F4F3EE" },
  { key: "cream", hex: "#F1E2B0" },
  { key: "yellow", hex: "#F6CB1A" },
  { key: "orange", hex: "#EF8121" },
  { key: "red", hex: "#D42A2E" },
  { key: "pink", hex: "#E5508A" },
  { key: "rose", hex: "#F4B3C8" },
  { key: "purple", hex: "#7A3E9D" },
  { key: "lavender", hex: "#B7A2DB" },
  { key: "navy", hex: "#22357F" },
  { key: "blue", hex: "#2C6ED6" },
  { key: "skyblue", hex: "#8EC7EE" },
  { key: "teal", hex: "#14A3A1" },
  { key: "darkgreen", hex: "#1E6A3A" },
  { key: "green", hex: "#39A845" },
  { key: "lime", hex: "#A9DA77" },
  { key: "brown", hex: "#6A3D1E" },
  { key: "tan", hex: "#C8935F" },
  { key: "grey", hex: "#8D9093" },
  { key: "black", hex: "#1D1D20" },
] as const;

export type ColourKey = (typeof PALETTE)[number]["key"];

export interface Board {
  /** Palette index per peg, row by row; null is an empty peg. */
  readonly beads: readonly (number | null)[];
  /** 0 = a loose bead, 1 = melted flat into its neighbours. Kept at 0 on empty pegs. */
  readonly melt: readonly number[];
}

export function emptyBoard(): Board {
  return { beads: new Array(CELLS).fill(null), melt: new Array(CELLS).fill(0) };
}

export function isEmpty(board: Board): boolean {
  return board.beads.every((b) => b === null);
}

export const index = (row: number, col: number) => row * SIZE + col;

/** The peg under a point given in board units (one unit = one peg), or null off the board. */
export function cellAt(x: number, y: number): number | null {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const col = Math.floor(x);
  const row = Math.floor(y);
  if (col < 0 || row < 0 || col >= SIZE || row >= SIZE) return null;
  return index(row, col);
}

/**
 * Puts `colour` on the given pegs. A peg that already holds a bead gets a
 * fresh, unmelted one.
 *
 * Both edits hand back the SAME board when they change nothing, which is how
 * the editor knows a stroke left no step to undo.
 */
export function place(board: Board, cells: readonly number[], colour: number): Board {
  const todo = cells.filter((i) => board.beads[i] !== colour || board.melt[i] !== 0);
  if (todo.length === 0) return board;
  const beads = [...board.beads];
  const melt = [...board.melt];
  for (const i of todo) {
    beads[i] = colour;
    melt[i] = 0;
  }
  return { beads, melt };
}

/** Picks the beads off the given pegs. */
export function remove(board: Board, cells: readonly number[]): Board {
  const todo = cells.filter((i) => board.beads[i] !== null);
  if (todo.length === 0) return board;
  const beads = [...board.beads];
  const melt = [...board.melt];
  for (const i of todo) {
    beads[i] = null;
    melt[i] = 0;
  }
  return { beads, melt };
}

/** The iron covers about 4 × 4 beads: a few passes do the board, and a spot can be skipped on purpose. */
export const IRON_SIZE = 4;

/** Seconds under the hot iron for a bead to melt flat. Long enough that a quick pass leaves it half done. */
export const MELT_SECONDS = 1.6;

/**
 * Without baking paper a bead this melted sticks to the iron and comes off
 * the board with it. Low enough that it happens before the bead looks done,
 * so the lesson ("paper first") arrives early.
 */
export const STICK_AT = 0.25;

/**
 * The pegs under the iron's sole plate, with the plate centred on (x, y) in
 * board units. A peg counts when its centre is inside the plate, the plate's
 * far edges excluded: closed at both ends, a plate centred on a peg (the
 * keyboard's iron always is) caught a fifth row and column.
 */
export function ironCells(x: number, y: number): number[] {
  const half = IRON_SIZE / 2;
  const out: number[] = [];
  const r0 = Math.max(0, Math.ceil(y - half - 0.5));
  const r1 = Math.min(SIZE - 1, Math.ceil(y + half - 0.5) - 1);
  const c0 = Math.max(0, Math.ceil(x - half - 0.5));
  const c1 = Math.min(SIZE - 1, Math.ceil(x + half - 0.5) - 1);
  for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) out.push(index(r, c));
  return out;
}

/**
 * The hot iron resting on `cells` for `seconds`.
 *
 * With paper, each bead there melts a little further: gradual, so uneven
 * ironing shows. Without paper, beads soften the same way until they reach
 * STICK_AT, and then they come off the board on the iron; `lifted` counts
 * them, so the editor can say why they vanished.
 */
export function iron(
  board: Board,
  cells: readonly number[],
  seconds: number,
  paper: boolean,
): { board: Board; lifted: number } {
  const step = seconds / MELT_SECONDS;
  let changed = false;
  let lifted = 0;
  const beads = [...board.beads];
  const melt = [...board.melt];
  for (const i of cells) {
    if (beads[i] === null) continue;
    // Flat already: under paper there is nothing left to do; without it, it
    // sticks to the iron like any other softened bead.
    if (paper && melt[i] >= 1) continue;
    const next = Math.min(1, melt[i] + step);
    changed = true;
    if (!paper && next >= STICK_AT) {
      beads[i] = null;
      melt[i] = 0;
      lifted++;
    } else {
      melt[i] = next;
    }
  }
  return { board: changed ? { beads, melt } : board, lifted };
}

/**
 * The beads' bounding box in pegs, or null for an empty board. The exported
 * emoji is cropped to it, so a small heart in the middle of the board fills
 * the emoji instead of sitting in a corner of a mostly empty square.
 */
export function bounds(board: Board): { top: number; left: number; bottom: number; right: number } | null {
  let top = SIZE;
  let left = SIZE;
  let bottom = -1;
  let right = -1;
  board.beads.forEach((b, i) => {
    if (b === null) return;
    const r = Math.floor(i / SIZE);
    const c = i % SIZE;
    top = Math.min(top, r);
    bottom = Math.max(bottom, r);
    left = Math.min(left, c);
    right = Math.max(right, c);
  });
  return bottom < 0 ? null : { top, left, bottom, right };
}

/**
 * The unfinished board kept on the device between visits: one per device, like
 * one pegboard on the table, whichever group the emoji ends up in.
 */
export const DRAFT_KEY = "theta:perler:draft:v1";

export function serializeDraft(board: Board): string {
  // Two decimals of melt is finer than the eye can tell, and keeps the draft small.
  return JSON.stringify({ beads: board.beads, melt: board.melt.map((m) => Math.round(m * 100) / 100) });
}

/**
 * A stored draft, or null when there is none or it is not a board. Storage is
 * written by an older build or a curious person, so nothing in it is trusted:
 * a wrong length, an unknown colour or a melt outside 0..1 discards it.
 */
export function parseDraft(raw: string | null | undefined): Board | null {
  if (!raw) return null;
  try {
    const data = JSON.parse(raw) as { beads?: unknown; melt?: unknown };
    const { beads, melt } = data;
    if (!Array.isArray(beads) || !Array.isArray(melt)) return null;
    if (beads.length !== CELLS || melt.length !== CELLS) return null;
    const okBead = (b: unknown) => b === null || (Number.isInteger(b) && (b as number) >= 0 && (b as number) < PALETTE.length);
    const okMelt = (m: unknown) => typeof m === "number" && m >= 0 && m <= 1;
    if (!beads.every(okBead) || !melt.every(okMelt)) return null;
    const board: Board = {
      beads: beads as (number | null)[],
      melt: (melt as number[]).map((m, i) => (beads[i] === null ? 0 : m)),
    };
    return isEmpty(board) ? null : board;
  } catch {
    return null;
  }
}
