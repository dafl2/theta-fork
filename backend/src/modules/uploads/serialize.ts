import type { UploadRow } from "../../data/uploads.ts";
import { RASTER_EXTENSIONS } from "../../lib/mime.ts";
import { displayRendition, mediaUrlV1 } from "../media/sign-url.ts";
import { wireScope } from "./scope.ts";
import type { Upload } from "../../schemas/uploads.ts";

/**
 * THE `Upload` RESOURCE
 *
 * ONE serializer, used by `POST /uploads`, by `GET /uploads/{id}` and by
 * anything else that ever needs to describe a file. The alternative — a route
 * assembling the shape from what it just wrote — is a second serializer, and
 * the two drift; `routes/v1/posts.ts#readPostDetail` makes the same argument
 * for posts and it applies here for the same reason.
 *
 * THE TIER IS AN ARGUMENT, NOT A LOOKUP. Whether the URLs get signed is
 * `mediaRepo.publicTierFor`, batched by the caller through
 * `modules/media/tier.ts`. Passing it in is what keeps this function pure and
 * keeps a page of twenty uploads from being twenty queries.
 */

/** 24 hours, §1.11's reaping window. */
const UNUSED_TTL_MS = 24 * 60 * 60 * 1000;

export function serializeUpload(
  row: UploadRow,
  input: {
    /** From `publicTierSet`. Decides signed vs plain, nothing else. */
    isPublic: boolean;
    /**
     * Whether any foreign key points at the row (`uploadsRepo.isReferenced`).
     * A referenced upload has no expiry — that is the whole of §1.11's reaping
     * contract, and it is why the field is `null` rather than a date in the
     * past.
     */
    isReferenced: boolean;
    /**
     * IS THE VIEWER THE UPLOADER? — and if not, `scope` is withheld.
     * `scope` carries a RAW SUBJECT ID (`{"type":"group","id":47}`), and the
     * viewer who may read an upload is NOT the same set as the viewers who may
     * know where it came from. Alice uploads into secret group 47, attaches the
     * file to a post in public group 9, and the upload becomes public tier —
     * at which point an anonymous `GET /uploads/{id}` published "group 47
     * exists and has a file in it", which is precisely the disclosure D7 and
     * §1.11 forbid.
     *
     * The field exists so a COMPOSER holding an id can re-read what it minted
     * the file for; that is a question only the uploader ever asks. Everybody
     * else gets `null`, which is the same value every `legacy` row already
     * carries, so no client can tell the two apart or has any reason to.
     *
     * This is the narrow half of the fix. The wide half is `findUploads` in
     * `data/content.ts` (Content domain) filtering by `scopeAdmits` so the
     * cross-scope attach cannot happen at all — until it lands, the leak is
     * reachable and this closes the read side of it.
     */
    isOwner: boolean;
  },
): Upload {
  /**
   * RENDITIONS EXIST ONLY FOR THINGS SHARP CAN RESIZE. `keyFor` in
   * `modules/media/serve.ts` answers a thumbnail request for a PDF with the
   * ORIGINAL, which is correct for a route (the vocabulary is shared) and
   * would be a trap in a representation: a client rendering
   * `renditions.thumb` on a 40 MB scan would download the scan. Same predicate
   * — `RASTER_EXTENSIONS` — so the two cannot disagree.
   */
  const raster = row.extension != null && RASTER_EXTENSIONS.has(row.extension);

  return {
    id: row.id,
    filename: row.originalFilename,
    contentType: row.contentType,
    filesize: row.filesize,
    width: row.width,
    height: row.height,
    url: mediaUrlV1(row.id, "full", input.isPublic),
    renditions: raster
      ? {
          thumb: mediaUrlV1(row.id, "thumb", input.isPublic),
          grid: mediaUrlV1(row.id, "grid", input.isPublic),
          display: mediaUrlV1(
            row.id,
            displayRendition(row.extension, row.width, row.height),
            input.isPublic,
          ),
        }
      : null,
    /**
     * STRAIGHT OFF THE ROW, FOR EVERY VIEWER. Unlike `scope` it discloses
     * nothing about anybody: it is a fact about the FILE, and a viewer allowed
     * to read the file is allowed to know whether it is finished. Withholding
     * it would break the one client that needs it — the composer, which reads
     * it off the `201` from `POST /uploads` to refuse a file that failed
     * outright, and which no longer polls for `ready` (OSO-490).
     */
    status: row.status,
    scope: input.isOwner ? wireScope(row) : null,
    createdAt: row.createdAt.toISOString(),
    expiresUnusedAt: input.isReferenced
      ? null
      : new Date(row.createdAt.getTime() + UNUSED_TTL_MS).toISOString(),
  };
}
