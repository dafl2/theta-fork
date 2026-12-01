/**
 * Extension -> content type, in one place.
 *
 * `uploads.content_type` is NULLABLE and stays null for an extension this
 * table does not name. That is deliberate and predates the uploads domain: an
 * invented `application/octet-stream` for every unknown file looks like data
 * and is worth nothing, and the Discourse version we migrated from had no such
 * column at all, so the ETL had to derive it the same way.
 *
 * The table was `src/etl/transform/body.ts#contentTypeFor`; the uploads domain
 * needs the identical mapping for a file arriving over HTTP, and two copies of
 * a lookup table is how the base62 alphabet came to be wrong in two places
 * (quirk U1).
 */
const CONTENT_TYPES: Readonly<Record<string, string>> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  svg: "image/svg+xml",
  bmp: "image/bmp",
  heic: "image/heic",
  heif: "image/heif",
  ico: "image/x-icon",
  mp4: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
  weba: "audio/webm",
  m4v: "video/x-m4v",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  wav: "audio/wav",
  ogg: "audio/ogg",
  oga: "audio/ogg",
  opus: "audio/opus",
  flac: "audio/flac",
  aac: "audio/aac",
  pdf: "application/pdf",
  txt: "text/plain",
  csv: "text/csv",
  zip: "application/zip",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  odt: "application/vnd.oasis.opendocument.text",
  ods: "application/vnd.oasis.opendocument.spreadsheet",
  odp: "application/vnd.oasis.opendocument.presentation",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
};

/**
 * The extensions `attachmentKindFor` files as a picture: the table's `image/*`
 * ones. The clients' copy is `next-app/lib/imageKind.ts`, held to this by
 * `test/alt-text-twin.test.ts` — a picture's description field is offered
 * exactly where the server will keep the words (OSO-1339).
 */
export const IMAGE_KIND_EXTENSIONS: readonly string[] = Object.keys(CONTENT_TYPES).filter((ext) =>
  CONTENT_TYPES[ext]!.startsWith("image/"),
);

/** `null` when the extension is not one we can name. */
export function contentTypeForExtension(
  extension: string | null | undefined,
): string | null {
  return CONTENT_TYPES[(extension ?? "").toLowerCase()] ?? null;
}

/**
 * Extensions we treat as images: they get the image size limit, the megapixel
 * guard, metadata stripping and thumbnails. SVG is an image for LIMIT purposes
 * but is never handed to the raster pipeline — see `hygiene.ts`.
 */
export const IMAGE_EXTENSIONS: ReadonlySet<string> = new Set([
  "jpg", "jpeg", "png", "gif", "webp", "avif", "heic", "heif", "bmp", "svg",
]);

/**
 * Extensions we treat as VIDEO: they get their own (much larger) size limit
 * and nothing else — no decode, no transcode, no thumbnail. `webm` moves here
 * from the attachment class, which is where it sat only because there was no
 * video class. See UPLOADS_MAX_VIDEO_SIZE_KB and spec §6.1 ruling 6.
 */
export const VIDEO_EXTENSIONS: ReadonlySet<string> = new Set([
  "mp4", "mov", "webm", "m4v",
]);

/** The subset the raster pipeline (sharp) will decode. */
export const RASTER_EXTENSIONS: ReadonlySet<string> = new Set([
  "jpg", "jpeg", "png", "gif", "webp", "avif", "heic", "heif",
]);

/**
 * The filename's extension, lowercased and stripped of anything that is not
 * alphanumeric. `null` when there is none.
 *
 * `Foto.JPEG` -> `jpeg`; `report.pdf?x=1` -> `pdfx1` (which then fails the
 * allowlist, which is the right answer for a filename like that).
 */
export function extensionOf(filename: string): string | null {
  const base = filename.split(/[/\\]/).pop() ?? filename;
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) return null;
  const ext = base.slice(dot + 1).toLowerCase().replace(/[^a-z0-9]/g, "");
  return ext === "" ? null : ext;
}

/**
 * What kind of thing is this file — decided from the upload ROW, not a claim.
 *
 * `post_attachments.kind` / `message_attachments.kind` is what the reader
 * branches on: `imageAttachments()` builds the gallery out of `image`,
 * `videoAttachments()` builds a player out of `video`, everything else is a
 * chip. A row filed under the wrong kind is therefore not a cosmetic error —
 * the file is DROPPED from the render, with no error anywhere. That is
 * OSO-437's second half: `kind` defaulted to `"image"` when the request
 * omitted it, so every video posted through the composer became an image row
 * that no renderer would draw. Stage had 0 `video` rows and 29 `image` ones.
 *
 * So the kind is derived HERE, from the `uploads` row the write path has
 * already fetched to check ownership and scope (§1.11), and a `kind` on the
 * request is not read. Three reasons the row is the better authority:
 *
 *   - IT IS THE ONE THAT IS TRUE. The extension the hygiene pass settled on is
 *     what `GET /uploads/{id}` serves; a client's `kind` came from
 *     `File.type`, which is the operating system's guess about a filename.
 *   - A CLIENT CANNOT ALWAYS SAY IT. The web composer's tray has three kinds
 *     (`image | video | file`) and no `audio` at all, so a voice memo could
 *     not be filed correctly by the client that uploaded it even in principle.
 *   - A WRONG VALUE FAILS SILENTLY, which is the one shape of failure a
 *     request field should never be able to cause.
 *
 * TRANSCODES ARE WHY THIS READS THE ROW AND NOT THE FILENAME. A `.mov` is
 * re-encoded by a job that rewrites `extension` and `content_type` to `mp4` /
 * `video/mp4` while `original_filename` stays `klip.mov`
 * (`modules/uploads/transcode.ts`). Both spellings are video, so the answer
 * happens not to change — but it is read from the columns the transcode
 * maintains, and every attach path filters to `status = 'ready'`, so what is
 * classified is always the finished file rather than the bytes on their way
 * out.
 *
 * The extension wins over `content_type` because it is the value the upload
 * pipeline validates, rewrites and serves by; `content_type` is the fallback
 * for a row whose extension this table cannot name.
 */
export type AttachmentKind = "image" | "video" | "audio" | "file";

export function attachmentKindFor(upload: {
  extension: string | null;
  contentType: string | null;
}): AttachmentKind {
  const type = contentTypeForExtension(upload.extension) ?? upload.contentType;
  if (type?.startsWith("image/")) return "image";
  if (type?.startsWith("video/")) return "video";
  if (type?.startsWith("audio/")) return "audio";
  return "file";
}
