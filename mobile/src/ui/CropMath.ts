/**
 * The crop screen's arithmetic (CropModal.tsx), pure so it is pinned by
 * scripts/check-groups.cjs. Worklets: the gestures clamp on the UI thread.
 *
 * The model: the image is drawn to COVER the frame at zoom 1 (`coverScale`),
 * scaled by `zoom` about its centre, and its centre sits `x`, `y` points off
 * the frame's centre. Zoom runs from `minZoom` (the whole picture inside the
 * frame, OSO-1589) to `MAX_ZOOM`; below 1 the frame shows bands of colour,
 * and the picture stays inside the frame on the side where it is the smaller.
 */
type Size = { width: number; height: number };
export type CropState = { zoom: number; x: number; y: number };

export const MAX_ZOOM = 5;

/** Points per image pixel at zoom 1: the smallest scale that still fills the frame. */
export function coverScale(img: Size, frame: Size): number {
  "worklet";
  return Math.max(frame.width / img.width, frame.height / img.height);
}

/** The smallest zoom (OSO-1589): the whole picture inside the frame, `contain`. At most 1. */
export function minZoom(img: Size, frame: Size): number {
  "worklet";
  return Math.min(frame.width / img.width, frame.height / img.height) / coverScale(img, frame);
}

/**
 * The nearest offset that keeps the frame filled at this zoom, on each side
 * where the picture is larger than the frame, and the picture inside the
 * frame where it is smaller: either way the room is half the difference.
 */
export function clampOffset(img: Size, frame: Size, zoom: number, x: number, y: number): { x: number; y: number } {
  "worklet";
  const s = coverScale(img, frame) * zoom;
  const mx = Math.abs(img.width * s - frame.width) / 2;
  const my = Math.abs(img.height * s - frame.height) / 2;
  return { x: Math.min(mx, Math.max(-mx, x)), y: Math.min(my, Math.max(-my, y)) };
}

/**
 * What the frame shows, in the image's own pixels — `ImageManipulator`'s crop
 * rectangle. Zoomed out (below 1), the part of the picture inside the frame.
 */
export function cropRect(img: Size, frame: Size, { zoom, x, y }: CropState): { originX: number; originY: number; width: number; height: number } {
  const s = coverScale(img, frame) * zoom;
  const originX = Math.max(0, Math.round((img.width * s - frame.width) / 2 / s - x / s));
  const originY = Math.max(0, Math.round((img.height * s - frame.height) / 2 / s - y / s));
  return {
    originX,
    originY,
    width: Math.min(img.width - originX, Math.round(frame.width / s)),
    height: Math.min(img.height - originY, Math.round(frame.height / s)),
  };
}

/**
 * A ZOOMED-OUT SAVE (OSO-1589): the saved picture's size, and where
 * `cropRect`'s piece goes in it, in its pixels; the rest is the colour.
 * As wide as the frame shows source pixels, at most 2048 (as a plain crop).
 */
export function bandLayout(
  img: Size,
  frame: Size,
  { zoom, x, y }: CropState,
): { width: number; height: number; piece: { x: number; y: number; width: number; height: number } } {
  const s = coverScale(img, frame) * zoom;
  const width = Math.max(1, Math.min(2048, Math.round(frame.width / s)));
  const k = width / frame.width;
  const rect = cropRect(img, frame, { zoom, x, y });
  const height = Math.round((width * frame.height) / frame.width);
  const left = Math.max(0, (frame.width - img.width * s) / 2 + x);
  const top = Math.max(0, (frame.height - img.height * s) / 2 + y);
  // On an axis the picture covers, the piece spans the whole save: rounding
  // in two steps (`rect`, then here) could leave a 1 px line of the colour.
  const coversX = img.width * s >= frame.width;
  const coversY = img.height * s >= frame.height;
  return {
    width,
    height,
    piece: {
      x: coversX ? 0 : Math.round(left * k),
      y: coversY ? 0 : Math.round(top * k),
      width: coversX ? width : Math.max(1, Math.round(rect.width * s * k)),
      height: coversY ? height : Math.max(1, Math.round(rect.height * s * k)),
    },
  };
}
