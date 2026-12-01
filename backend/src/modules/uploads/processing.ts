import { VIDEO_EXTENSIONS } from "../../lib/mime.ts";
import type { UploadStatus } from "../../data/uploads.ts";
import type { PreparedUpload } from "./hygiene.ts";

/**
 * DOES THIS FILE NEED WORK AFTER THE REQUEST? — THE SEAM
 *
 * `theta-internal/port/media-pipeline.md` §3.2. This is the ONE predicate that decides
 * whether `POST /uploads` answers with a finished file or with a promise, and
 * it is a separate function from the route for exactly one reason: so that the
 * day a transcoder lands, the change is this file and not the upload handler.
 *
 * That day is slice 6, and this is the line it changed. A video needs work;
 * nothing else does. `theta.transcode`
 * (`modules/uploads/transcode.ts`) probes the file, remuxes or re-encodes it
 * to H.264/AAC MP4 and rewrites the row to describe what it produced. Until it
 * finishes, `uploads.status` is `processing`.
 *
 * §3.4 SAID THE COMPOSER WAITS FOR THAT AND OSO-490 REVERSED IT. A
 * `processing` upload IS attachable now (`contentRepo.findUploads`); what
 * waits is the POST, held back by `published_at` until the worker settles it.
 * Only `failed` is refused at attach time.
 *
 * The three things that had to be true in `routes/v1/uploads.ts` AT THE SAME
 * COMMIT as this flip — written here, next to the line that causes them,
 * because each fails silently on its own:
 *
 *   1. the bytes go to a STAGING key (`stagingKey()`, §3.2) rather than the
 *      original key, because `url` will be rewritten and the member's HEVC
 *      `.mov` must not occupy the canonical address of the file we serve;
 *   2. the insert passes `status: "processing"` — which it already did, from
 *      this predicate, through `initialStatus()` below;
 *   3. `theta.transcode` is enqueued with the new id AFTER the transaction
 *      commits — a job that starts against an uncommitted row finds nothing,
 *      answers `skipped: "gone"` and never comes back, leaving the row
 *      `processing` forever and the composer spinning until its five-minute
 *      timeout.
 *
 * WHY A PREDICATE OVER `PreparedUpload` AND NOT OVER THE RAW FILE
 * `prepareUpload` has already applied the allowlist, the size class and the
 * hygiene pass, and it may have CHANGED the extension (heic → jpg). Deciding
 * from the member's filename would decide about a file we are not storing.
 *
 * IT DOES NOT LOOK AT THE BYTES, on purpose. "Is this already an H.264 MP4 we
 * could have left alone?" is a question only `ffprobe` can answer, and the
 * answer costs a subprocess and a temp file — in the request, on every upload.
 * The job asks it instead, and answers it with a remux measured in seconds
 * (§3.1). A `.mp4` that needed nothing therefore still takes the slow road
 * through the queue; what it does not take is a re-encode.
 */
export function needsProcessing(prepared: PreparedUpload): boolean {
  return VIDEO_EXTENSIONS.has(prepared.extension);
}

/**
 * The status a freshly-created upload gets, from the same predicate.
 *
 * A tiny function, and it exists so the route reads as the state machine
 * rather than as a ternary: `POST /uploads` says `status: initialStatus(...)`
 * and never has to name either state itself.
 */
export function initialStatus(prepared: PreparedUpload): UploadStatus {
  return needsProcessing(prepared) ? "processing" : "ready";
}
