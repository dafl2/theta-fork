/**
 * KREARUMMET: a cover picture made by hand. A sheet of karton, pieces cut out
 * of photos with the saks, laid on it, glued down with the limstift, and
 * copied on the kopimaskine. This file is the geometry and the karton; it
 * knows nothing about React or the DOM, so it can be tested and shared.
 *
 * The karton is always `KARTON_W` units wide and as tall as the cover's shape
 * says. A piece keeps the outline it was cut along in its PHOTO's pixels, and
 * a placement (centre, scale, angle) puts that outline on the karton. So a
 * copy is the same outline with its own placement, and nothing is resampled
 * until the finished picture is drawn.
 */

export type Pt = { x: number; y: number };

/** The karton's width in units. Its height is `KARTON_W / aspect`. */
export const KARTON_W = 1200;
/** The white paper rim a hand-cut piece keeps, in karton units. */
export const EDGE = 5;

export type Piece = {
  id: string;
  /** The photo it was cut from (a grey copy is a photo of its own). */
  source: string;
  /** Where the saks went, in the photo's pixels. Closed. */
  shape: Pt[];
  /** The piece's centre on the karton. */
  x: number;
  y: number;
  /** Karton units per photo pixel. */
  scale: number;
  /** Degrees, clockwise. */
  angle: number;
  /** Glued pieces lie flat and stay where they are. */
  glued: boolean;
};

/**
 * A strip of tape from `a` to `b` on the karton. It lies on top of every
 * piece and holds the ones it was laid across (`holds`): a held piece is as
 * stuck as a glued one, until the tape comes off.
 */
export type Tape = { id: string; a: Pt; b: Pt; holds: string[] };

/** `tapes` is missing on a karton kept from before there was tape. */
export type Scene = { karton: KartonKey; pieces: Piece[]; tapes?: Tape[] };

/** Matte clear tape: its width on the karton, the shortest strip worth laying, its colour. */
export const TAPE_W = 44;
export const TAPE_MIN = 40;
export const TAPE = "#FFFFFF";
export const TAPE_ALPHA = 0.55;

export const tapesOf = (scene: Scene): Tape[] => scene.tapes ?? [];

/** Glued down, or held by a strip of tape: either way it will not budge. */
export const stuck = (scene: Scene, piece: Piece): boolean =>
  piece.glued || tapesOf(scene).some((t) => t.holds.includes(piece.id));

/** The pieces a strip from `a` to `b` would hold: the top one under each bit of it. */
export function tapeOver(pieces: Piece[], a: Pt, b: Pt): string[] {
  const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 8));
  const held = new Set<string>();
  for (let i = 0; i <= n; i++) {
    const hit = pieceAt(pieces, { x: a.x + ((b.x - a.x) * i) / n, y: a.y + ((b.y - a.y) * i) / n });
    if (hit) held.add(hit.id);
  }
  return [...held];
}

/** The strip's outline: straight along its sides, torn in a zigzag at both ends. */
export function tapePath(tape: Pick<Tape, "a" | "b">): Pt[] {
  const { a, b } = tape;
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const u = { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
  const n = { x: -u.y, y: u.x };
  const h = TAPE_W / 2;
  const TEETH = 6;
  const at = (end: Pt, across: number, along: number): Pt => ({
    x: end.x + n.x * across + u.x * along,
    y: end.y + n.y * across + u.y * along,
  });
  const points: Pt[] = [];
  // Down the far end, then back up the near one.
  for (let i = 0; i <= TEETH; i++) points.push(at(b, h - (TAPE_W * i) / TEETH, i % 2 ? 5 : 0));
  for (let i = 0; i <= TEETH; i++) points.push(at(a, -h + (TAPE_W * i) / TEETH, i % 2 ? -5 : 0));
  return points;
}

export type Layer = { piece: Piece; tape?: undefined } | { tape: Tape; piece?: undefined };

/**
 * Everything on the karton, bottom to top. A strip of tape lies just above
 * the top-most piece it holds, so a piece laid down later goes over it; tape
 * that holds nothing is on the karton itself, under every piece.
 */
export function stack(scene: Scene): Layer[] {
  const tapes = tapesOf(scene);
  const above = (i: number) =>
    tapes.filter((t) => scene.pieces.reduce((top, p, j) => (t.holds.includes(p.id) ? j : top), -1) === i).map((tape) => ({ tape }));
  return [...above(-1), ...scene.pieces.flatMap((piece, i) => [{ piece }, ...above(i)])];
}

/** What a press on the karton finds: the top-most piece or strip of tape under the point. */
export function topAt(scene: Scene, p: Pt): Layer | null {
  const layers = stack(scene);
  for (let i = layers.length - 1; i >= 0; i--) {
    const l = layers[i];
    if (l.tape ? inside(tapePath(l.tape), p) : pieceAt([l.piece], p)) return l;
  }
  return null;
}

// --- karton ---------------------------------------------------------------------

export type KartonKey =
  | "white"
  | "cream"
  | "yellow"
  | "orange"
  | "red"
  | "rose"
  | "purple"
  | "blue"
  | "skyblue"
  | "green"
  | "darkgreen"
  | "brown"
  | "black"
  | "sunset"
  | "sea"
  | "meadow"
  | "heather"
  | "night";

/** A solid sheet is one colour; a gradient one runs from top left to bottom right. */
export type Karton = { key: KartonKey; colours: [string] | [string, string] };

export const KARTONS: Karton[] = [
  { key: "white", colours: ["#FBFAF6"] },
  { key: "cream", colours: ["#F3E7CC"] },
  { key: "yellow", colours: ["#F6D04D"] },
  { key: "orange", colours: ["#EE8A3C"] },
  { key: "red", colours: ["#C9393A"] },
  { key: "rose", colours: ["#F2B6C3"] },
  { key: "purple", colours: ["#7E5AA8"] },
  { key: "blue", colours: ["#2F5FA7"] },
  { key: "skyblue", colours: ["#9CCBEA"] },
  { key: "green", colours: ["#6BAF5C"] },
  { key: "darkgreen", colours: ["#2F5E3E"] },
  { key: "brown", colours: ["#8A5A3B"] },
  { key: "black", colours: ["#2A2A2C"] },
  { key: "sunset", colours: ["#F7B267", "#E5627F"] },
  { key: "sea", colours: ["#A6E1E8", "#2F6FAE"] },
  { key: "meadow", colours: ["#E3EE9A", "#4E9A5A"] },
  { key: "heather", colours: ["#F4C1D6", "#8A6BC1"] },
  { key: "night", colours: ["#28305E", "#7A4C9E"] },
];

export const kartonOf = (key: KartonKey): Karton => KARTONS.find((k) => k.key === key) ?? KARTONS[1];

/** Light karton gets dark marks over it (the selection, the handle), dark karton light ones. */
export function isDark(k: Karton): boolean {
  const lum = (hex: string) => {
    const n = parseInt(hex.slice(1), 16);
    return (0.299 * ((n >> 16) & 255) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) / 255;
  };
  return k.colours.reduce((s, c) => s + lum(c), 0) / k.colours.length < 0.5;
}

// --- outlines -------------------------------------------------------------------

export function bbox(points: Pt[]) {
  let minX = Infinity,
    minY = Infinity,
    maxX = -Infinity,
    maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { minX, minY, maxX, maxY, w: maxX - minX, h: maxY - minY, cx: (minX + maxX) / 2, cy: (minY + maxY) / 2 };
}

/** The enclosed area (shoelace), whichever way round the saks went. */
export function area(points: Pt[]): number {
  let s = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i];
    const b = points[(i + 1) % points.length];
    s += a.x * b.y - b.x * a.y;
  }
  return Math.abs(s) / 2;
}

/** Drops points closer than `min` to the last one kept: a slow hand leaves hundreds. */
export function thin(points: Pt[], min: number): Pt[] {
  const out: Pt[] = [];
  for (const p of points) {
    const last = out[out.length - 1];
    if (!last || Math.hypot(p.x - last.x, p.y - last.y) >= min) out.push(p);
  }
  return out;
}

/** Chaikin's corner cutting on a closed outline: a shaky line becomes a scissor's curve. */
export function smooth(points: Pt[], rounds = 2): Pt[] {
  let pts = points;
  for (let r = 0; r < rounds && pts.length >= 3; r++) {
    const next: Pt[] = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      next.push({ x: 0.75 * a.x + 0.25 * b.x, y: 0.75 * a.y + 0.25 * b.y });
      next.push({ x: 0.25 * a.x + 0.75 * b.x, y: 0.25 * a.y + 0.75 * b.y });
    }
    pts = next;
  }
  return pts;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/**
 * What a stroke of the saks cuts out of a `w` × `h` photo: the line closed
 * back to where it started, kept inside the photo, thinned and rounded. Null
 * when it is too small to be a piece (a tap, a scribble along one edge).
 */
export function cutOut(stroke: Pt[], w: number, h: number): Pt[] | null {
  const inside = stroke.map((p) => ({ x: clamp(p.x, 0, w), y: clamp(p.y, 0, h) }));
  // Thinned well before the rounding, which makes four points of each one.
  const shape = smooth(thin(inside, Math.max(w, h) / 150), 2);
  if (shape.length < 6 || area(shape) < w * h * 0.002) return null;
  return shape.map((p) => ({ x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 }));
}

/** The whole photo as a piece, for "Brug hele billedet". */
export const wholePhoto = (w: number, h: number): Pt[] => [
  { x: 0, y: 0 },
  { x: w, y: 0 },
  { x: w, y: h },
  { x: 0, y: h },
];

export const pathOf = (points: Pt[]): string =>
  points.map((p, i) => `${i === 0 ? "M" : "L"}${p.x} ${p.y}`).join(" ") + " Z";

// --- placement ------------------------------------------------------------------

const rad = (deg: number) => (deg * Math.PI) / 180;

/** A point of the piece's photo, on the karton. */
export function toKarton(piece: Piece, local: Pt): Pt {
  const b = bbox(piece.shape);
  const dx = (local.x - b.cx) * piece.scale;
  const dy = (local.y - b.cy) * piece.scale;
  const c = Math.cos(rad(piece.angle));
  const s = Math.sin(rad(piece.angle));
  return { x: piece.x + dx * c - dy * s, y: piece.y + dx * s + dy * c };
}

/** A point of the karton, in the piece's photo. */
export function toLocal(piece: Piece, p: Pt): Pt {
  const b = bbox(piece.shape);
  const c = Math.cos(rad(-piece.angle));
  const s = Math.sin(rad(-piece.angle));
  const dx = p.x - piece.x;
  const dy = p.y - piece.y;
  return { x: (dx * c - dy * s) / piece.scale + b.cx, y: (dx * s + dy * c) / piece.scale + b.cy };
}

/** The SVG transform that puts the piece's photo pixels on the karton. */
export function transformOf(piece: Piece): string {
  const b = bbox(piece.shape);
  return `translate(${piece.x} ${piece.y}) rotate(${piece.angle}) scale(${piece.scale}) translate(${-b.cx} ${-b.cy})`;
}

export function inside(points: Pt[], p: Pt): boolean {
  // The winding number, not even-odd: a cut that goes round twice is drawn
  // filled (SVG and canvas fill nonzero), so it must be found there too.
  let wind = 0;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[j];
    const b = points[i];
    const left = (b.x - a.x) * (p.y - a.y) - (p.x - a.x) * (b.y - a.y);
    if (a.y <= p.y) {
      if (b.y > p.y && left > 0) wind++;
    } else if (b.y <= p.y && left < 0) wind--;
  }
  return wind !== 0;
}

/** The top-most piece under a karton point, paper rim included. */
export function pieceAt(pieces: Piece[], p: Pt): Piece | null {
  for (let i = pieces.length - 1; i >= 0; i--) {
    const piece = pieces[i];
    const local = toLocal(piece, p);
    if (inside(piece.shape, local)) return piece;
    // The rim is outside the outline: test a few points around the tap.
    const r = EDGE / piece.scale;
    if ([0, 90, 180, 270].some((a) => inside(piece.shape, { x: local.x + r * Math.cos(rad(a)), y: local.y + r * Math.sin(rad(a)) }))) {
      return piece;
    }
  }
  return null;
}

/** The longest side of a piece on the karton, unrotated. */
export const longSide = (piece: Pick<Piece, "shape" | "scale">) => {
  const b = bbox(piece.shape);
  return Math.max(b.w, b.h) * piece.scale;
};

/** Small enough to still grab, big enough to still see the karton. */
export function clampScale(piece: Pick<Piece, "shape">, scale: number): number {
  const b = bbox(piece.shape);
  const side = Math.max(b.w, b.h);
  return clamp(scale, 40 / side, (3 * KARTON_W) / side);
}

/**
 * A new piece in the middle of the karton, laid down by hand: a little
 * crooked, and sized so it fits with room to spare. A whole photo fills most
 * of the height (the simple cover: one picture on a coloured sheet); a cut-out
 * bit takes less, so there is room for the next.
 */
export function laidDown(
  id: string,
  source: string,
  shape: Pt[],
  aspect: number,
  opts: { whole: boolean; tilt: number },
): Piece {
  const b = bbox(shape);
  const H = KARTON_W / aspect;
  const room = opts.whole ? 0.84 : 0.62;
  const scale = Math.min((H * room) / b.h, (KARTON_W * room) / b.w);
  return { id, source, shape, x: KARTON_W / 2, y: H / 2, scale, angle: opts.tilt, glued: false };
}

/**
 * The current cover, straight and edge to edge over the whole karton: a new
 * cover started from the old one (OSO-1650). It was cropped to this shape, so
 * it fits; one a pixel off overhangs a little rather than leave a sliver of
 * karton showing.
 */
export function filling(id: string, source: string, w: number, h: number, aspect: number): Piece {
  const H = KARTON_W / aspect;
  const scale = Math.max(KARTON_W / w, H / h);
  return { id, source, shape: wholePhoto(w, h), x: KARTON_W / 2, y: H / 2, scale, angle: 0, glued: false };
}

/** A piece moved to the top of the pile, as one picked up off the table is. */
export function onTop(pieces: Piece[], id: string): Piece[] {
  const i = pieces.findIndex((p) => p.id === id);
  if (i < 0 || i === pieces.length - 1) return pieces;
  return [...pieces.slice(0, i), ...pieces.slice(i + 1), pieces[i]];
}

export function update(pieces: Piece[], id: string, change: Partial<Piece>): Piece[] {
  return pieces.map((p) => (p.id === id ? { ...p, ...change } : p));
}

/** A piece's centre kept on the karton: its middle can go to the edge, never past it, so it can always be picked up again. */
export function onKarton(at: Pt, aspect: number): Pt {
  return { x: clamp(at.x, 0, KARTON_W), y: clamp(at.y, 0, KARTON_W / aspect) };
}
