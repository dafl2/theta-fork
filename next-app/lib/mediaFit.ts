/**
 * A picture's box at its own shape inside `maxW` × `maxH` (OSO-1447): the
 * whole picture, never cropped, as large as the box allows. Shared by the web's
 * and the app's DM pictures, so both draw a message's picture the same size.
 * `w`/`h` are the attachment's pixel size, null when the server does not know
 * it; the picture is then taken as `fallbackRatio` (width / height).
 */
export function fitBox(
  w: number | null,
  h: number | null,
  maxW: number,
  maxH: number,
  fallbackRatio = 1,
): { width: number; height: number } {
  const ratio = w && h ? w / h : fallbackRatio;
  const width = Math.min(maxW, maxH * ratio);
  return { width: Math.round(width), height: Math.round(width / ratio) };
}
