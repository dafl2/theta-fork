import type { Board } from "./board";
import { toSvg } from "./render";

/**
 * The emoji's pixel size. An emoji is drawn at 16–28px, so 128 covers a 4×
 * screen with room to spare, and a 16-peg board is 8px a peg at most.
 */
export const EMOJI_PX = 128;

/**
 * The board as the PNG file the add-emoji forms upload, as if it had been
 * picked from disk. Rasterised by the browser from `toSvg`, so the file shows
 * exactly the beads the board drew. Web only: the app does the same through
 * react-native-svg's `toDataURL`.
 *
 * Named `perler.png`, so the forms' shortcode suggestion (`slugifyEmojiName`)
 * starts at `:perler:`.
 */
export async function boardToPng(board: Board): Promise<File> {
  const svg = toSvg(board, EMOJI_PX);
  if (!svg) throw new Error("empty board");
  const img = new Image();
  img.width = EMOJI_PX;
  img.height = EMOJI_PX;
  // A data URL rather than a blob URL: nothing to revoke, and an SVG data URL
  // never taints the canvas, so `toBlob` below is allowed.
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await img.decode();
  const canvas = document.createElement("canvas");
  canvas.width = EMOJI_PX;
  canvas.height = EMOJI_PX;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("no 2d context");
  ctx.drawImage(img, 0, 0, EMOJI_PX, EMOJI_PX);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("toBlob failed");
  return new File([blob], "perler.png", { type: "image/png" });
}
