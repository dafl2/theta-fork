import { PALETTE, SIZE, bounds, type Board } from "./board";

/**
 * WHAT THE BEADS LOOK LIKE, as plain shapes in board units (one unit = one
 * peg). The web board draws them as React SVG elements, the app as
 * react-native-svg elements, and `toSvg` writes them out as the file the emoji
 * is made from. One description, so the picture you iron is the picture you get.
 *
 * Seen from above a loose bead is a ring: a shaded disc with a hole. Ironing
 * makes it spread, so neighbours that are both melted grow a neck between
 * them, and its hole shrink. Fully ironed beads still keep a pinhole and the
 * little diamond gaps at their corners, as real ironed beads do.
 */

/** A loose bead's radius and hole, in pegs. Smaller than 0.5 so loose neighbours do not touch. */
const BEAD_R = 0.45;
const HOLE_R = 0.22;
/** How far a fully melted bead spreads: past 0.5, so it merges with a melted neighbour. */
const MELT_R = 0.56;
/** How much of the hole is left when fully melted. */
const HOLE_LEFT = 0.3;
/** Melt below which neighbours do not join yet. */
const NECK_FROM = 0.3;

export interface Disc {
  kind: "disc";
  key: string;
  cx: number;
  cy: number;
  r: number;
  colour: number;
  /** How round and shaded it still looks: 1 for a loose bead, lower as it flattens. */
  shade: number;
}
export interface Neck {
  kind: "neck";
  key: string;
  x: number;
  y: number;
  w: number;
  h: number;
  colour: number;
}
export interface Hole {
  key: string;
  cx: number;
  cy: number;
  r: number;
  colour: number;
}
export interface Drawing {
  /** Painted in order: necks first, then discs over them. */
  shapes: (Disc | Neck)[];
  /** Cut out of everything above, so the board (or nothing, in the file) shows through. */
  holes: Hole[];
  /** The palette indexes in use, for the gradients a renderer must define. */
  colours: number[];
}

export function draw(board: Board): Drawing {
  const necks: Neck[] = [];
  const discs: Disc[] = [];
  const holes: Hole[] = [];
  const used = new Set<number>();

  for (let i = 0; i < board.beads.length; i++) {
    const colour = board.beads[i];
    if (colour === null) continue;
    used.add(colour);
    const m = board.melt[i];
    const row = Math.floor(i / SIZE);
    const col = i % SIZE;
    const cx = col + 0.5;
    const cy = row + 0.5;
    discs.push({ kind: "disc", key: `d${i}`, cx, cy, r: BEAD_R + (MELT_R - BEAD_R) * m, colour, shade: 1 - 0.75 * m });
    holes.push({ key: `h${i}`, cx, cy, r: HOLE_R * (1 - (1 - HOLE_LEFT) * m), colour });

    // A neck to the right-hand and the lower neighbour; each half in its own
    // bead's colour, so two colours meet in the middle as they do when ironed.
    for (const [dr, dc] of [
      [0, 1],
      [1, 0],
    ] as const) {
      const r2 = row + dr;
      const c2 = col + dc;
      if (r2 >= SIZE || c2 >= SIZE) continue;
      const j = r2 * SIZE + c2;
      const other = board.beads[j];
      if (other === null) continue;
      const f = Math.min(m, board.melt[j]);
      if (f <= NECK_FROM) continue;
      const t = 0.85 * ((f - NECK_FROM) / (1 - NECK_FROM));
      if (dc === 1) {
        necks.push({ kind: "neck", key: `n${i}r`, x: cx, y: cy - t / 2, w: 0.5, h: t, colour });
        necks.push({ kind: "neck", key: `n${i}r2`, x: cx + 0.5, y: cy - t / 2, w: 0.5, h: t, colour: other });
      } else {
        necks.push({ kind: "neck", key: `n${i}d`, x: cx - t / 2, y: cy, w: t, h: 0.5, colour });
        necks.push({ kind: "neck", key: `n${i}d2`, x: cx - t / 2, y: cy + 0.5, w: t, h: 0.5, colour: other });
      }
    }
  }
  return { shapes: [...necks, ...discs], holes, colours: [...used].sort((a, b) => a - b) };
}

/** `#rrggbb` moved toward white (amount > 0) or black (amount < 0). */
export function shadeHex(hex: string, amount: number): string {
  const n = parseInt(hex.slice(1), 16);
  const ch = (v: number) => {
    const out = amount >= 0 ? v + (255 - v) * amount : v * (1 + amount);
    return Math.round(Math.max(0, Math.min(255, out)))
      .toString(16)
      .padStart(2, "0");
  };
  return `#${ch((n >> 16) & 255)}${ch((n >> 8) & 255)}${ch(n & 255)}`;
}

/**
 * The three stops of a bead's shading: light where the lamp catches its top
 * left, its own colour, and a darker rim. Shared by every renderer so the web
 * board, the app and the saved file shade alike.
 */
export function beadStops(colour: number): { light: string; base: string; dark: string } {
  const base = PALETTE[colour].hex;
  return { light: shadeHex(base, 0.45), base, dark: shadeHex(base, -0.3) };
}

/**
 * The square the saved emoji shows, in pegs: the beads' bounding box, made
 * square around its centre, plus room for melted beads that spread past their
 * peg. Null for an empty board.
 */
export function cropBox(board: Board): { x: number; y: number; size: number } | null {
  const b = bounds(board);
  if (!b) return null;
  const pad = MELT_R - 0.5 + 0.04;
  const w = b.right - b.left + 1;
  const h = b.bottom - b.top + 1;
  const size = Math.max(w, h) + 2 * pad;
  return { x: b.left + w / 2 - size / 2, y: b.top + h / 2 - size / 2, size };
}

const n = (v: number) => Number(v.toFixed(3));

/**
 * The beads as a standalone SVG document, cropped to them, on a transparent
 * background: what the emoji PNG is rasterised from. Null for an empty board.
 */
export function toSvg(board: Board, px: number): string | null {
  const box = cropBox(board);
  if (!box) return null;
  const d = draw(board);
  const defs = d.colours
    .map((c) => {
      const s = beadStops(c);
      return `<radialGradient id="g${c}" cx="0.36" cy="0.32" r="0.75"><stop offset="0" stop-color="${s.light}"/><stop offset="0.55" stop-color="${s.base}"/><stop offset="1" stop-color="${s.dark}"/></radialGradient>`;
    })
    .join("");
  const holes = d.holes.map((h) => `<circle cx="${n(h.cx)}" cy="${n(h.cy)}" r="${n(h.r)}" fill="#000"/>`).join("");
  const shapes = d.shapes
    .map((s) =>
      s.kind === "neck"
        ? `<rect x="${n(s.x)}" y="${n(s.y)}" width="${n(s.w)}" height="${n(s.h)}" fill="${PALETTE[s.colour].hex}"/>`
        : `<circle cx="${n(s.cx)}" cy="${n(s.cy)}" r="${n(s.r)}" fill="${PALETTE[s.colour].hex}"/>` +
          `<circle cx="${n(s.cx)}" cy="${n(s.cy)}" r="${n(s.r)}" fill="url(#g${s.colour})" opacity="${n(s.shade)}"/>`,
    )
    .join("");
  const rims = d.holes
    .map((h) => `<circle cx="${n(h.cx)}" cy="${n(h.cy)}" r="${n(h.r)}" fill="none" stroke="${beadStops(h.colour).dark}" stroke-width="0.05" opacity="0.6"/>`)
    .join("");
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="${n(box.x)} ${n(box.y)} ${n(box.size)} ${n(box.size)}">` +
    `<defs>${defs}<mask id="holes" maskUnits="userSpaceOnUse" x="-1" y="-1" width="${SIZE + 2}" height="${SIZE + 2}"><rect x="-1" y="-1" width="${SIZE + 2}" height="${SIZE + 2}" fill="#fff"/>${holes}</mask></defs>` +
    `<g mask="url(#holes)">${shapes}</g>${rims}</svg>`
  );
}
