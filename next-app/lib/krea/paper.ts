/**
 * KREARUMMET in the browser: photos in, the finished cover out. The screen
 * draws the same scene with SVG (`components/krea/KreaDialog.tsx`); this draws
 * it once more on a canvas, at the cover's real size.
 */
import { EDGE, KARTON_W, TAPE, TAPE_ALPHA, bbox, kartonOf, stuck, stack, tapePath, type Scene } from "./collage";

/** `blob` is what the draft keeps (`./draft`); `url` and `img` are made from it. */
export type Photo = { id: string; url: string; w: number; h: number; img: HTMLImageElement; blob: Blob };

/** A phone photo is 4000 px and more; a cover is 1800. Twice that is room enough to zoom in. */
const LONG_SIDE = 2400;
/** The finished cover's width in pixels. */
export const OUT_W = 1800;

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("image"));
    img.src = url;
  });
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("blob"))), type, quality),
  );
}

/** A photo from its bytes: one just made below, or one a draft kept. */
export async function photoFromBlob(id: string, blob: Blob): Promise<Photo> {
  const url = URL.createObjectURL(blob);
  try {
    const img = await loadImage(url);
    return { id, url, w: img.naturalWidth, h: img.naturalHeight, img, blob };
  } catch (e) {
    URL.revokeObjectURL(url);
    throw e;
  }
}

/**
 * A picked file (or a URL the cropper already has) as a photo on the table,
 * made small enough to work with. Always drawn afresh, so the photo is ours
 * (the caller's URL is not kept) and its bytes can go in the draft.
 */
export async function loadPhoto(id: string, from: Blob | string): Promise<Photo> {
  const url = typeof from === "string" ? from : URL.createObjectURL(from);
  try {
    const original = await loadImage(url);
    const k = Math.min(1, LONG_SIDE / Math.max(original.naturalWidth, original.naturalHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(original.naturalWidth * k);
    canvas.height = Math.round(original.naturalHeight * k);
    const ctx = canvas.getContext("2d")!;
    // On white paper: a see-through logo would come out of the JPEG on black.
    ctx.fillStyle = "#FFFFFF";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(original, 0, 0, canvas.width, canvas.height);
    return await photoFromBlob(id, await toBlob(canvas, "image/jpeg", 0.92));
  } finally {
    if (typeof from !== "string") URL.revokeObjectURL(url);
  }
}

/**
 * The kopimaskine's black-and-white copy: grey, a little harder than the
 * original, and a touch warm, like toner on cheap paper.
 */
export async function greyCopy(id: string, photo: Photo): Promise<Photo> {
  const canvas = document.createElement("canvas");
  canvas.width = photo.w;
  canvas.height = photo.h;
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(photo.img, 0, 0);
  const data = ctx.getImageData(0, 0, photo.w, photo.h);
  const d = data.data;
  for (let i = 0; i < d.length; i += 4) {
    const l = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    const v = Math.max(0, Math.min(255, (l - 128) * 1.35 + 132));
    d[i] = v;
    d[i + 1] = v * 0.99;
    d[i + 2] = v * 0.96;
  }
  ctx.putImageData(data, 0, 0);
  return photoFromBlob(id, await toBlob(canvas, "image/jpeg", 0.9));
}

/**
 * The karton's grain: a small tile of soft speckle, shared by the screen (as a
 * pattern image) and the finished picture, so both have the same paper.
 */
let grain: string | null = null;
export function grainTile(): string {
  if (grain) return grain;
  const size = 96;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";
  const data = ctx.createImageData(size, size);
  // A fixed seed: the same paper every time, not a new sheet per render.
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < data.data.length; i += 4) {
    const dark = rnd() < 0.5;
    data.data[i] = data.data[i + 1] = data.data[i + 2] = dark ? 0 : 255;
    data.data[i + 3] = Math.round(rnd() * 22);
  }
  ctx.putImageData(data, 0, 0);
  grain = canvas.toDataURL("image/png");
  return grain;
}

/** How a piece's shadow falls: lifted off the karton, or glued flat to it. */
export const SHADOW = {
  loose: { dy: 7, blur: 9, alpha: 0.28 },
  lifted: { dy: 14, blur: 16, alpha: 0.3 },
  glued: { dy: 1.2, blur: 1.6, alpha: 0.25 },
} as const;

/** The finished cover: karton, grain, and every piece with its rim and shadow. */
export async function renderCover(scene: Scene, aspect: number, photos: Map<string, Photo>): Promise<File> {
  const H = KARTON_W / aspect;
  const k = OUT_W / KARTON_W;
  const canvas = document.createElement("canvas");
  canvas.width = OUT_W;
  canvas.height = Math.round(H * k);
  const ctx = canvas.getContext("2d")!;
  ctx.scale(k, k);

  const karton = kartonOf(scene.karton);
  if (karton.colours.length === 2) {
    const g = ctx.createLinearGradient(0, 0, KARTON_W, H);
    g.addColorStop(0, karton.colours[0]);
    g.addColorStop(1, karton.colours[1]);
    ctx.fillStyle = g;
  } else {
    ctx.fillStyle = karton.colours[0];
  }
  ctx.fillRect(0, 0, KARTON_W, H);
  const tile = await loadImage(grainTile());
  ctx.fillStyle = ctx.createPattern(tile, "repeat")!;
  ctx.fillRect(0, 0, KARTON_W, H);

  for (const layer of stack(scene)) {
    if (layer.tape) {
      const strip = new Path2D();
      tapePath(layer.tape).forEach((p, i) => (i === 0 ? strip.moveTo(p.x, p.y) : strip.lineTo(p.x, p.y)));
      strip.closePath();
      ctx.save();
      ctx.shadowColor = `rgba(40, 30, 20, ${SHADOW.glued.alpha})`;
      ctx.shadowBlur = SHADOW.glued.blur * k;
      ctx.shadowOffsetY = SHADOW.glued.dy * k;
      ctx.globalAlpha = TAPE_ALPHA;
      ctx.fillStyle = TAPE;
      ctx.fill(strip);
      ctx.restore();
      continue;
    }
    const piece = layer.piece;
    const photo = photos.get(piece.source);
    if (!photo) continue;
    const b = bbox(piece.shape);
    const outline = new Path2D();
    piece.shape.forEach((p, i) => (i === 0 ? outline.moveTo(p.x, p.y) : outline.lineTo(p.x, p.y)));
    outline.closePath();

    ctx.save();
    // The shadow is cast in karton space, before the turn, so it always falls downwards.
    const s = stuck(scene, piece) ? SHADOW.glued : SHADOW.loose;
    ctx.shadowColor = `rgba(40, 30, 20, ${s.alpha})`;
    ctx.shadowBlur = s.blur * k;
    ctx.shadowOffsetY = s.dy * k;
    ctx.translate(piece.x, piece.y);
    ctx.rotate((piece.angle * Math.PI) / 180);
    ctx.scale(piece.scale, piece.scale);
    ctx.translate(-b.cx, -b.cy);

    // The paper rim: the outline drawn fat in white, under the photo. Only
    // the rim casts the shadow; the fill casting one too would darken it
    // twice where the two overlap.
    ctx.lineJoin = "round";
    ctx.lineWidth = (2 * EDGE) / piece.scale;
    ctx.strokeStyle = ctx.fillStyle = "#FDFCF8";
    ctx.stroke(outline);
    ctx.shadowColor = "transparent";
    ctx.fill(outline);

    ctx.clip(outline);
    ctx.drawImage(photo.img, 0, 0, photo.w, photo.h);
    ctx.restore();
  }

  const blob = await toBlob(canvas, "image/jpeg", 0.9);
  return new File([blob], "krearummet.jpg", { type: "image/jpeg" });
}
