import { describe, it, expect } from "vitest";
import jsQR from "jsqr";
import qrcode from "qrcode-generator";
import { QR_ERROR_CORRECTION, QUIET, drawQr, qrFileName, qrSvg } from "../draw";
import { qrFor } from "../encode";

/**
 * THE INVITE QR CODE STILL SCANS — OSO-1543
 *
 * The drawing changes the code on purpose: it clears the middle for the mark
 * and forces the cleared area's corner cells dark. Whether a phone still reads
 * it is the whole feature, so the first test paints the drawing's own module
 * path into pixels and reads it back with a decoder. The decoder here (jsQR)
 * is the weaker of the two the look was measured with, so passing it is the
 * stricter bar.
 *
 * THE LINKS ARE THE SHAPE REAL ONES HAVE (`shortInviteToken`, backend
 * src/modules/auth/tokens.ts: key id, a dot, 32 base64url characters, an x):
 * a group's open link is 75 characters on app.theta.dk and a personal one 80.
 * At the level the code is made at (Q) both are 45 modules a side, the size
 * where an alignment pattern sits under the cleared middle. The long form from
 * before the short tokens (64 hex, 106 and 111 characters) is here too, since
 * a key rotation or a rollback can hand one out: the longer of those is 53.
 */

const TOKEN = "k1.AAAAAAAAMDnZk3mQ8vT1xYp7LrN2sWc9x";
const LONG = `k1.${"3fa9c1d27b604e85".repeat(4)}`;
const LINKS = [
  "https://app.theta.dk/i/Ab3xK9",
  `https://app.theta.dk/invitationer/link/${TOKEN}`,
  `https://app.theta.dk/invitationer/personlig/${TOKEN}`,
  `https://app.theta.dk/invitationer/link/${LONG}`,
  `https://app.theta.dk/invitationer/personlig/${LONG}`,
];

/** The module path (`M c r h w v1 h-w z` runs) as RGBA pixels, `px` a module, quiet zone included. */
function paint(modules: string, n: number, px: number) {
  const side = (n + QUIET * 2) * px;
  const data = new Uint8ClampedArray(side * side * 4).fill(255);
  for (const [, c, r, w] of modules.matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/g)) {
    for (let y = (+r + QUIET) * px; y < (+r + QUIET + 1) * px; y++) {
      for (let x = (+c + QUIET) * px; x < (+c + QUIET + +w) * px; x++) {
        data[(y * side + x) * 4] = data[(y * side + x) * 4 + 1] = data[(y * side + x) * 4 + 2] = 0;
      }
    }
  }
  return { data, side };
}

describe("drawQr", () => {
  it("has the real links at the lengths the comment says", () => {
    expect(LINKS.map((l) => l.length)).toEqual([29, 75, 80, 106, 111]);
  });

  it.each(LINKS)("reads back as the link it was made from: %s", (link) => {
    const d = qrFor(link);
    const n = d.width - QUIET * 2;
    for (const px of [4, 10]) {
      const { data, side } = paint(d.modules, n, px);
      expect(jsQR(data, side, side)?.data).toBe(link);
    }
  });

  it("reads back a short link, which at M did not even as a perfect render", () => {
    const link = "https://app.theta.dk/";
    const d = qrFor(link);
    const { data, side } = paint(d.modules, d.width - QUIET * 2, 6);
    expect(jsQR(data, side, side)?.data).toBe(link);
  });

  it("clears whole cells in the middle and forces the cleared area's corners dark", () => {
    // Every module light: whatever is dark afterwards, the drawing put there.
    const n = 37;
    const light = drawQr(n, () => false);
    // hole = 9 cells from 14; radius 2.7 leaves exactly one cell at each corner.
    expect(light.modules).toBe("M14 14h1v1h-1zM22 14h1v1h-1zM14 22h1v1h-1zM22 22h1v1h-1z");

    // Every module dark: the cleared cells are the only light ones, and none is cut.
    const dark = drawQr(n, () => true);
    const { data, side } = paint(dark.modules, n, 1);
    let lightCells = 0;
    for (let i = 0; i < side * side; i++) if (data[i * 4] === 255) lightCells++;
    expect(lightCells).toBe(side * side - n * n + (9 * 9 - 4));
  });

  it("is 45 modules a side for a real link, with a three-cell stepped corner the mark stays clear of", () => {
    expect(qrFor(LINKS[1]).width - QUIET * 2).toBe(45);
    expect(qrFor(LINKS[2]).width - QUIET * 2).toBe(45);
    expect(qrFor(LINKS[4]).width - QUIET * 2).toBe(53);

    // All light: only the forced corner cells are dark. 11 cells from 17, three a corner.
    const d = drawQr(45, () => false);
    const cells = [...d.modules.matchAll(/M(\d+) (\d+)h(\d+)/g)].flatMap(([, c, r, w]) => Array.from({ length: +w }, (_, i) => `${+c + i},${r}`));
    expect(cells.sort()).toEqual(
      ["17,17", "18,17", "17,18", "26,17", "27,17", "27,18", "17,26", "17,27", "18,27", "27,26", "26,27", "27,27"].sort(),
    );

    // The mark's box (299 x 466 path units about the centre) against the nearest
    // forced cells: the cells at rows 17 and 27 reach in to columns 19 and 26,
    // and the mark is narrower than that at any height.
    const half = (299 / 2) * d.markAt.scale;
    expect(22.5 - half).toBeGreaterThan(19);
    expect(22.5 + half).toBeLessThan(26);
  });

  it("encodes a link as UTF-8, so one with Danish letters reads back as itself", () => {
    const link = "https://app.theta.dk/grupper/fællesspisning-på-nørrebro";
    const d = qrFor(link);
    const { data, side } = paint(d.modules, d.width - QUIET * 2, 6);
    expect(jsQR(data, side, side)?.data).toBe(link);
  });

  it("centres the mark in the cleared middle", () => {
    const d = drawQr(37, () => false);
    expect(d.markAt).toMatchObject({ x: 18.5, y: 18.5 });
    // 466 path units tall, drawn 0.8 of a module shorter than the 9 cleared.
    expect(d.markAt.scale * 466).toBeCloseTo(8.2);
  });

  it("is a square box: the code and its quiet zone, nothing under it", () => {
    expect(drawQr(37, () => false)).toMatchObject({ x: -4, y: -4, width: 45, height: 45 });
  });
});

describe("qrSvg", () => {
  it("is a standalone document with the code and the mark, and no text or font", () => {
    const qr = qrcode(0, QR_ERROR_CORRECTION);
    qr.addData(LINKS[0]);
    qr.make();
    const d = drawQr(qr.getModuleCount(), (r, c) => qr.isDark(r, c));
    const svg = qrSvg(d);
    expect(svg.startsWith(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="-4 -4 `)).toBe(true);
    expect(svg).toContain(`d="${d.modules}"`);
    expect(svg).toContain(`fill-rule="evenodd"`);
    expect(svg).not.toMatch(/<text|font/);
    expect(svg.endsWith("</g></svg>")).toBe(true);
  });
});

describe("qrFileName", () => {
  it("names the file after the group or the label, safely", () => {
    expect(qrFileName("Cykelklubben Nørrebro / 2026")).toBe("theta-qr-cykelklubben-nørrebro-2026");
    expect(qrFileName("")).toBe("theta-qr");
    expect(qrFileName(null)).toBe("theta-qr");
    expect(qrFileName("../../etc")).toBe("theta-qr-etc");
    // Cut to length first: a cut that lands on a separator leaves no trailing hyphen.
    expect(qrFileName("Foreningen for cyklister på Nørrebro og omegn")).toBe("theta-qr-foreningen-for-cyklister-på-nørrebro-og");
  });
});
