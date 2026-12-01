import { MARK_BOX, MARK_HOLE, MARK_OUTER } from "./mark";

/**
 * THE INVITE QR CODE (OSO-1543), as plain shapes in module units (one unit =
 * one square of the code). The web draws them as SVG elements and on a canvas,
 * the app as react-native-svg elements, and `qrSvg` writes them out as a file.
 * One description, so the code on the screen is the code in the download.
 *
 * Dependency-free on purpose, like `lib/perler/render.ts`: the app imports this
 * file (mobile/metro.config.js watches next-app/lib). So it does not make the
 * code either: each client hands it the modules from `qrcode-generator`.
 *
 * THE LOOK IS MEASURED, not chosen by eye (qr.demo.theta.dk, two decoders over
 * short, invite-length and long links at 200 to 3000 px):
 *  - plain square modules. Round dots read 12 of 50 with the weaker decoder.
 *  - error correction Q. M was tried first for its larger squares (a real link,
 *    75 or 80 characters, is 37 modules a side at M against 45 at Q), but the
 *    cleared middle spends nearly all of M's margin: scattered damage to 1% of
 *    the squares left 3 to 6% of marked M codes readable, against 78% at Q, and
 *    a short link ("https://app.theta.dk/") did not decode at M even as a
 *    perfect render. An iPhone camera could not read the M demo (2026-11-26).
 *  - no text in the picture: the code and the mark, nothing else. Whoever
 *    makes the poster sets the words around it.
 *  - the white around the mark is WHOLE cells in a stepped rounded outline, so
 *    no module is cut through, and the corner cells it leaves are forced dark,
 *    or a light one there squares the corner off again.
 */

/** White modules around the code: the QR standard's minimum. */
export const QUIET = 4;
/** The level the caller encodes at. See above before changing it. */
export const QR_ERROR_CORRECTION = "Q";
/** gray-900, the web's `--foreground` in light. Always on white, in either theme. */
export const QR_INK = "#111827";

export interface QrDrawing {
  /** The picture's box, in modules: the code and its quiet zone. */
  x: number;
  y: number;
  width: number;
  height: number;
  /** Every dark module, as one path. */
  modules: string;
  /** The mark, filled `evenodd`, under `markTransform`. */
  mark: string;
  markTransform: string;
  /** The same placement in numbers, for a canvas: translate, scale, translate back. */
  markAt: { x: number; y: number; scale: number; cx: number; cy: number };
}

/** `n` modules a side, `isDark(row, col)` from the encoder. */
export function drawQr(n: number, isDark: (row: number, col: number) => boolean): QrDrawing {
  // The cleared middle: an odd number of modules, about a quarter of the side.
  let hole = Math.round(n * 0.24);
  if (hole % 2 === 0) hole += 1;
  const h0 = (n - hole) / 2;
  const rad = hole * 0.3;
  const inBox = (r: number, c: number) => r >= h0 && r < h0 + hole && c >= h0 && c < h0 + hole;
  const cleared = (r: number, c: number) => {
    const dx = Math.max(0, Math.abs(c + 0.5 - n / 2) - (hole / 2 - rad));
    const dy = Math.max(0, Math.abs(r + 0.5 - n / 2) - (hole / 2 - rad));
    return dx * dx + dy * dy <= rad * rad;
  };
  const dark = (r: number, c: number) => c < n && (inBox(r, c) ? !cleared(r, c) : isDark(r, c));

  // Each row's runs as one rectangle, all in one path, so no seams show between squares.
  let modules = "";
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (!dark(r, c)) continue;
      let end = c;
      while (dark(r, end + 1)) end++;
      modules += `M${c} ${r}h${end - c + 1}v1h-${end - c + 1}z`;
      c = end;
    }
  }

  const scale = (hole - 0.8) / MARK_BOX.height;
  const markAt = { x: n / 2, y: n / 2, scale, cx: MARK_BOX.cx, cy: MARK_BOX.cy };

  const side = n + QUIET * 2;

  return {
    x: -QUIET,
    y: -QUIET,
    width: side,
    height: side,
    modules,
    mark: `${MARK_OUTER} ${MARK_HOLE}`,
    markTransform: `translate(${markAt.x} ${markAt.y}) scale(${scale}) translate(${-markAt.cx} ${-markAt.cy})`,
    markAt,
  };
}

/** The drawing as a standalone SVG document on white, 16 px a module. Shapes only: no text, no font. */
export function qrSvg(d: QrDrawing): string {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${d.x} ${d.y} ${d.width} ${d.height}" width="${d.width * 16}" height="${d.height * 16}">` +
    `<rect x="${d.x}" y="${d.y}" width="${d.width}" height="${d.height}" fill="#fff"/>` +
    `<g fill="${QR_INK}"><path shape-rendering="crispEdges" d="${d.modules}"/>` +
    `<path fill-rule="evenodd" transform="${d.markTransform}" d="${d.mark}"/></g></svg>`
  );
}

/** A file name for the saved code: `theta-qr` plus the group's name or the link's label, made safe. */
export function qrFileName(name?: string | null): string {
  const slug = (name ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9æøå]+/g, "-")
    .slice(0, 40)
    .replace(/^-|-$/g, "");
  return slug ? `theta-qr-${slug}` : "theta-qr";
}
