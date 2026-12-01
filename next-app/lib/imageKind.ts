/**
 * WHICH FILES THE SERVER STORES AS PICTURES — the clients' copy (OSO-1339).
 *
 * The server decides an attachment's kind from the upload's extension
 * (`attachmentKindFor`, backend/src/lib/mime.ts): an `image/*` type in its
 * table is a picture, anything else a file. The composers used to decide by
 * `File.type`, so a TIFF or a JPEG XL showed a picture's tile and its
 * description field, then became a file chip on the post with the words
 * thrown away. They ask this instead, and `backend/test/alt-text-twin.test.ts`
 * holds the list to the server's.
 */
export const IMAGE_KIND_EXTENSIONS = [
  "jpg", "jpeg", "png", "gif", "webp", "avif", "svg", "bmp", "heic", "heif", "ico",
] as const;

const IMAGES: ReadonlySet<string> = new Set(IMAGE_KIND_EXTENSIONS);

/**
 * Will the server file this as a picture? By the name's extension. A name
 * with none falls back to the type: the server refuses such a file at upload
 * (no extension, no allowlist entry), so the type only decides what its tile
 * draws until the refusal arrives.
 */
export function storedAsImage(name: string, type: string): boolean {
  const dot = name.lastIndexOf(".");
  const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
  return ext ? IMAGES.has(ext) : type.startsWith("image/");
}
