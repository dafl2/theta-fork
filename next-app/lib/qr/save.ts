import { QR_INK, qrSvg, type QrDrawing } from "./draw";

/** About this wide; the exact width is a whole number of pixels per module. */
const PNG_WIDTH = 2048;

/**
 * The drawing as a PNG. Painted straight onto a canvas, with a whole number of
 * pixels per module so every square edge lands on a pixel: scaled any other
 * way the squares come out with soft edges.
 */
export async function qrPng(d: QrDrawing): Promise<Blob> {
  const px = Math.max(1, Math.round(PNG_WIDTH / d.width));
  const canvas = document.createElement("canvas");
  canvas.width = d.width * px;
  canvas.height = d.height * px;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no canvas");

  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = QR_INK;
  ctx.scale(px, px);
  ctx.translate(-d.x, -d.y);
  ctx.fill(new Path2D(d.modules));

  ctx.save();
  ctx.translate(d.markAt.x, d.markAt.y);
  ctx.scale(d.markAt.scale, d.markAt.scale);
  ctx.translate(-d.markAt.cx, -d.markAt.cy);
  ctx.fill(new Path2D(d.mark), "evenodd");
  ctx.restore();

  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("no png"))), "image/png"),
  );
}

export function qrSvgBlob(d: QrDrawing): Blob {
  return new Blob([qrSvg(d)], { type: "image/svg+xml" });
}
