import { describe, expect, it } from "vitest";
import { KARTON_W, TAPE_W, area, inside, clampScale, cutOut, filling, laidDown, longSide, onTop, pieceAt, stack, stuck, tapeOver, topAt, toKarton, toLocal, wholePhoto, type Piece, type Pt } from "../collage";

const circle = (cx: number, cy: number, r: number, n = 60): Pt[] =>
  Array.from({ length: n }, (_, i) => ({ x: cx + r * Math.cos((i / n) * 2 * Math.PI), y: cy + r * Math.sin((i / n) * 2 * Math.PI) }));

const piece = (over: Partial<Piece> = {}): Piece => ({
  id: "p1",
  source: "f1",
  shape: wholePhoto(400, 200),
  x: 600,
  y: 200,
  scale: 0.5,
  angle: 0,
  glued: false,
  ...over,
});

describe("cutOut", () => {
  it("closes a stroke into a piece of about the area drawn", () => {
    const shape = cutOut(circle(500, 400, 200), 1000, 800)!;
    expect(shape).not.toBeNull();
    expect(area(shape) / (Math.PI * 200 * 200)).toBeGreaterThan(0.9);
    expect(area(shape) / (Math.PI * 200 * 200)).toBeLessThan(1.01);
  });

  it("keeps the cut inside the photo", () => {
    const shape = cutOut(circle(0, 0, 300), 1000, 800)!;
    expect(shape.every((p) => p.x >= 0 && p.y >= 0)).toBe(true);
  });

  it("is nothing for a tap or a scribble", () => {
    expect(cutOut([{ x: 5, y: 5 }], 1000, 800)).toBeNull();
    expect(cutOut(circle(500, 400, 8), 1000, 800)).toBeNull();
  });
});

describe("placement", () => {
  it("maps a photo point to the karton and back, turned and sized", () => {
    const p = piece({ angle: 37, scale: 0.8 });
    const local = { x: 123, y: 45 };
    const back = toLocal(p, toKarton(p, local));
    expect(back.x).toBeCloseTo(local.x);
    expect(back.y).toBeCloseTo(local.y);
  });

  it("lays a whole photo in the middle, within the karton", () => {
    const p = laidDown("p1", "f1", wholePhoto(4000, 3000), 3, { whole: true, tilt: 0 });
    expect([p.x, p.y]).toEqual([KARTON_W / 2, KARTON_W / 6]);
    expect(3000 * p.scale).toBeLessThan(KARTON_W / 3);
  });

  it("lays the old cover straight over the whole karton, edge to edge", () => {
    const p = filling("p1", "f1", 1800, 600, 3);
    expect([p.x, p.y, p.angle]).toEqual([KARTON_W / 2, KARTON_W / 6, 0]);
    expect(1800 * p.scale).toBeCloseTo(KARTON_W);
    expect(600 * p.scale).toBeCloseTo(KARTON_W / 3);
    // A cover a pixel off the karton's shape still covers all of it.
    const q = filling("p2", "f1", 1800, 590, 3);
    expect(1800 * q.scale).toBeGreaterThanOrEqual(KARTON_W);
    expect(590 * q.scale).toBeCloseTo(KARTON_W / 3);
  });

  it("finds the top piece under a point, and none beside them", () => {
    const below = piece({ id: "a" });
    const above = piece({ id: "b", x: 650 });
    expect(pieceAt([below, above], { x: 620, y: 200 })?.id).toBe("b");
    expect(pieceAt([below, above], { x: 505, y: 200 })?.id).toBe("a");
    expect(pieceAt([below, above], { x: 100, y: 20 })).toBeNull();
  });

  it("picks a piece up onto the top of the pile", () => {
    const pile = [piece({ id: "a" }), piece({ id: "b" }), piece({ id: "c" })];
    expect(onTop(pile, "a").map((p) => p.id)).toEqual(["b", "c", "a"]);
    expect(onTop(pile, "c")).toBe(pile);
  });

  it("keeps a piece big enough to grab and small enough to see past", () => {
    const p = piece();
    expect(longSide({ shape: p.shape, scale: clampScale(p, 0.0001) })).toBeCloseTo(40);
    expect(longSide({ shape: p.shape, scale: clampScale(p, 1000) })).toBeCloseTo(3 * KARTON_W);
  });
});

describe("tape", () => {
  // The piece lies from x 500 to 700 and y 150 to 250.
  it("holds the pieces it is laid across, and only those", () => {
    const pieces = [piece(), piece({ id: "p2", x: 1000 })];
    expect(tapeOver(pieces, { x: 450, y: 200 }, { x: 560, y: 200 })).toEqual(["p1"]);
    expect(tapeOver(pieces, { x: 450, y: 200 }, { x: 1050, y: 200 })).toEqual(["p1", "p2"]);
    expect(tapeOver(pieces, { x: 100, y: 20 }, { x: 300, y: 20 })).toEqual([]);
  });

  it("makes a held piece as stuck as a glued one, until it comes off", () => {
    const p = piece();
    const tape = { id: "t1", a: { x: 450, y: 200 }, b: { x: 560, y: 200 }, holds: ["p1"] };
    expect(stuck({ karton: "cream", pieces: [p] }, p)).toBe(false);
    expect(stuck({ karton: "cream", pieces: [p], tapes: [tape] }, p)).toBe(true);
    expect(stuck({ karton: "cream", pieces: [p] }, { ...p, glued: true })).toBe(true);
  });

  it("is found under a press on the strip, not beside it", () => {
    const tape = { id: "t1", a: { x: 100, y: 100 }, b: { x: 300, y: 100 }, holds: [] };
    const scene = { karton: "cream" as const, pieces: [], tapes: [tape] };
    expect(topAt(scene, { x: 200, y: 110 })?.tape?.id).toBe("t1");
    expect(topAt(scene, { x: 200, y: 100 + TAPE_W })).toBeNull();
  });

  it("lies over the piece it holds and under a piece laid on it later", () => {
    const tape = { id: "t1", a: { x: 450, y: 200 }, b: { x: 560, y: 200 }, holds: ["p1"] };
    const loose = { id: "t2", a: { x: 50, y: 20 }, b: { x: 200, y: 20 }, holds: [] };
    const scene = { karton: "cream" as const, pieces: [piece(), piece({ id: "p2", x: 620 })], tapes: [tape, loose] };
    expect(stack(scene).map((l) => l.tape?.id ?? l.piece?.id)).toEqual(["t2", "p1", "t1", "p2"]);
    // Where the later piece covers the tape, a press finds the piece.
    expect(topAt(scene, { x: 540, y: 200 })?.piece?.id).toBe("p2");
    expect(topAt(scene, { x: 480, y: 200 })?.tape?.id).toBe("t1");
  });
});

describe("inside", () => {
  it("finds the middle of a cut that goes round twice", () => {
    const twice = [...circle(0, 0, 100), ...circle(0, 0, 100)];
    expect(inside(twice, { x: 0, y: 0 })).toBe(true);
    expect(inside(twice, { x: 150, y: 0 })).toBe(false);
  });
});
