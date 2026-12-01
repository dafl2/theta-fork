import { z } from "zod";
import { UPLOAD_STATUSES } from "../data/uploads.ts";
import { UploadScopeSchema } from "../modules/uploads/scope.ts";
import { entityId, timestamp } from "./common.ts";

/**
 * Uploads, on the wire — spec §2.9 / §1.11 / D16.
 *
 * WHAT LEFT THE SHAPE, and none of it is an oversight:
 *
 *   short_url / short_path   the `upload://<base62>.<ext>` scheme. It exists
 *                            so a markdown body can name a file, and §1.12
 *                            deletes exactly that: attachments are ROWS in
 *                            both directions, `next-app/lib/postRaw.ts` goes
 *                            with them (C1). Publishing the token would keep
 *                            the round trip alive on the new surface.
 *   thumbnail_width/height   two columns describing ONE stored rendition of a
 *                            fixed size. `renditions` replaces them (C16/U11)
 *                            and is generated on demand, so there is no row to
 *                            keep in sync and no way for the pair to disagree
 *                            with the image.
 *   original_filename        -> `filename`. Nothing is named after Discourse
 *   content_type             -> `contentType`. (§1.2 / D2).
 */

/**
 * The named renditions of an image (§1.11), or `null` for anything that is not
 * one — a PDF, a video, a zip.
 *
 * `null` RATHER THAN THREE URLs THAT 404. The variant vocabulary is shared by
 * every kind of upload and asking a document for a thumbnail is not an error
 * (`modules/media/serve.ts#keyFor` answers with the original), so a client
 * that trusted `renditions.thumb` on a PDF would render the whole file into a
 * 128px box. One nullable object says "there is no smaller version of this".
 *
 * THE KEYS ARE §1.11's, THE PIXELS ARE NOT — quirk S0-13. The spec fixes
 * `{thumb: 512, grid: 1024}`; the shipped allowlist renders 128 and 512, and
 * `modules/media/sign-url.ts` is the single place that knows the mapping. That
 * is a pixel decision and not a contract one: the wire keys are these three
 * (`display` since OSO-922), whatever they resolve to.
 */
export const RenditionsSchema = z
  .object({
    /** List-shaped surfaces: the composer strip, a document row's icon. */
    thumb: z.string(),
    /** The feed's image grid. */
    grid: z.string(),
    /** The lightbox: longest edge at most 2048 px, or the original where that
     *  copy would lose an animation or a phone's width (`displayRendition`). */
    display: z.string(),
  })
  .meta({ id: "Renditions" });

/**
 * One stored file.
 *
 * `url` IS THE FAST PATH AND `GET /uploads/{id}/content` IS THE STABLE ONE
 * (D16). This URL is either plain-and-immutable (public tier) or carries
 * `?exp=&sig=` and dies within two hours (protected tier), which is what lets
 * an `<Image>` with no `Authorization` header render it and a CDN cache it.
 * Anything that has to survive longer than the window — an `<a href>` in a
 * mail, a bookmark — uses the content endpoint, which re-checks the session
 * and 302s to whatever the current URL is.
 */
export const UploadSchema = z
  .object({
    id: entityId("upload"),
    /** The name the member's file had. Sanitised; never a path. */
    filename: z.string(),
    contentType: z.string().nullable(),
    /** Bytes as STORED — after EXIF stripping and any HEIC->JPEG conversion. */
    filesize: z.number().int().nonnegative(),
    /** `null` for anything that is not a raster image. */
    width: z.number().int().nullable(),
    height: z.number().int().nullable(),
    url: z.string(),
    renditions: RenditionsSchema.nullable(),
    /**
     * Is this file finished? — media pipeline §3.2 / §3.4.
     * `ready` on every upload this service produces today, because everything
     * it does to a file it does inside `POST /uploads`. The other two states
     * exist for work that cannot fit in a request — a video transcode — and
     * this field is how a composer holding an id finds out.
     *
     *   ready        `url` serves the file.
     *   processing   the bytes behind `url` are the member's ORIGINAL and will
     *                be replaced. The id MAY be attached (OSO-490 reverses
     *                D1): what waits is the post, which stays visible to its
     *                author alone until the worker is done.
     *   failed       the work could not be done. The upload is REFUSED: the
     *                original is deliberately not offered as a fallback (§3.5),
     *                because serving it is the symptom OSO-437 reported. The
     *                client tells the member and drops the file.
     *
     * A CLIENT MAY TREAT `processing` AS "NOT YET" AND `failed` AS "NO", and
     * needs no other vocabulary: the server refuses a non-`ready` id at attach
     * time anyway, so a client that ignored this field would lose an attachment
     * silently rather than post a broken one.
     */
    status: z.enum(UPLOAD_STATUSES),
    /**
     * What the uploader declared this file was for, authorized at write time
     * (§1.11).
     *
     * `null` in two cases, and a client must treat them the same:
     *  - the row predates the vocabulary (`legacy`) — every migrated upload and
     *    every `/theta`-era one — where reporting an invented scope would be a
     *    lie the client could act on;
     *  - THE VIEWER IS NOT THE UPLOADER. The scope names a raw group or
     *    conversation id, and an upload can become readable by people who have
     *    no business learning that subject exists (a file minted in a secret
     *    group, attached to a post in a public one). The field is here so a
     *    composer can re-read what it minted; nobody else asks.
     */
    scope: UploadScopeSchema.nullable(),
    createdAt: timestamp(),
    /**
     * WHEN THE REAPER MAY TAKE THIS FILE, and `null` once something points at
     * it (§1.11: "an upload with no FK pointing at it after 24 h is reapable …
     * a real FK keeps it").
     *
     * It is a STATEMENT OF THE CONTRACT, not its input: the reaper asks the
     * foreign keys, which is what makes it unable to repeat PR #108, where a
     * polymorphic reference table nobody remembered to write let live cover
     * images be collected. The field exists so a composer holding an id for
     * twenty minutes knows whether it still has time.
     */
    expiresUnusedAt: timestamp().nullable(),
  })
  .meta({ id: "Upload" });

export type Upload = z.infer<typeof UploadSchema>;

/**
 * WHAT `POST /uploads/video` HANDS BACK — OSO-645 V4.
 *
 * A video is not uploaded THROUGH this service (V1): the composer asks here for
 * a place to put it, gets the `Upload` row (already `processing`) plus the TUS
 * credentials to stream the bytes straight to Bunny, and this service never
 * touches a video byte. The row is the identity — its `id` is what a post
 * attaches — and `tus` is spent once and discarded.
 *
 * `headers` is deliberately a loose record: it is the exact set
 * `tus-js-client` must echo, minted per upload, and the client's only job is
 * to pass them through unread. Naming each one in the contract would couple the
 * wire to Bunny's header spelling for no client that inspects them.
 */
export const VideoUploadTicketSchema = z
  .object({
    upload: UploadSchema,
    tus: z.object({
      endpoint: z.string(),
      expires: z.number().int(),
      headers: z.record(z.string(), z.string()),
    }),
  })
  .meta({ id: "VideoUploadTicket" });

export type VideoUploadTicket = z.infer<typeof VideoUploadTicketSchema>;

/*
 * THERE IS NO `RENDITION_NAMES` HERE, AND THERE MUST NOT BE ONE.
 *
 * `?rendition=` on `GET /uploads/{id}/content` is a spec extension (the
 * signature covers `(id, rendition, expiry)`, so a content link that could only
 * ever reach `full` cannot serve the thumbnail a notification email wants) and
 * its vocabulary is `RENDITIONS` in `src/modules/media/sign-url.ts`, which is
 * `Object.keys(RENDITION_VARIANTS)` — the one place that knows which rendition
 * names the signer can actually produce.
 *
 * A hand-written copy lived here until the batch-1 review found it: nothing
 * imported it, so the next rendition added to `RENDITION_VARIANTS` would have
 * been wired in through whichever of the two lists the next author found first,
 * and a query enum that disagrees with the signer 404s a URL it minted itself.
 * Import `RENDITIONS` from `modules/media/sign-url.ts`.
 */
