import { isSafeKey, keyForUrl, uploadStore } from "../uploads/store.ts";

/**
 * READING A FEEDBACK ATTACHMENT'S BYTES BACK OUT OF THE STORE
 *
 * Two callers, and they are the only two: `POST …/linear-issue` copies the
 * screenshots into Linear's asset store, and `POST …/transcribe` feeds the
 * voice memo to ffmpeg. Both need the ACTUAL BYTES, which no media URL gives
 * them — a signed `/api/v1/media/<id>/full` is for a browser, and having the
 * server fetch its own HTTP endpoint to read a file it already owns would be a
 * round trip through the authorization it just performed.
 *
 * `keyForUrl` RETURNS NULL FOR ANYTHING THAT IS NOT `/uploads/…`, AND THAT
 * GUARD STAYS. Every value reaching this function today comes out of the
 * database, so it is free; the failure mode if it were ever missing is SSRF —
 * a row whose `voice_url` somebody could influence would turn this into a
 * fetcher for arbitrary targets. It is the same argument
 * `src/routes/admin-feedback.ts` made and it is not weakened by moving here.
 *
 * `/uploads/…` IS NOT THE SAME PROPERTY AS "A KEY THIS STORE COULD HAVE
 * written", and the difference was a 500. `keyForUrl` is a string operation:
 * it strips a prefix and inverts `urlForKey`.
 * `/uploads/../../../../etc/passwd` passes it and yields
 * `../../../../etc/passwd`, which `isSafeKey` rejects — and the local driver
 * used to reject it by THROWING out of `pathFor`, outside its own try/catch.
 * The throw escaped this function, escaped `buildIssueDescription`, was not a
 * `LinearError`, and both staff routes answered `500 internalError` where the
 * contract says `502 mediaUnreadable` (review batch 6, finding 4). No
 * traversal ever occurred; the defect was the error contract.
 *
 * The store answers `null` for an unsafe key now, under BOTH drivers, and the
 * same check is repeated here for the reason `pathFor` gives for repeating
 * it: this function's `null` is a promise to its callers, and a promise that
 * depends on which driver is configured is not one.
 */

export interface StoredFile {
  data: Buffer;
  contentType: string | null;
  filename: string;
}

/**
 * The bytes behind one of OUR OWN storage urls, or `null`.
 *
 * `null` covers four cases a caller must NOT tell apart in its own logic and
 * generally reports as one refusal: the url is not one of ours, the key it
 * reduces to is not one this store could have written, the key is not in the
 * store, and the object is gone. What the caller does with `null` differs —
 * the Linear description degrades to naming the url, the transcribe route
 * answers `502 mediaUnreadable` — and that is the caller's decision.
 *
 * IT DOES NOT THROW FOR A BAD `url`. Every value it is handed comes out of a
 * column the legacy `POST /theta/feedback` filled with an unvalidated
 * `z.string()`, so "this string is nonsense" is ordinary input, not an
 * exception.
 */
export async function readStoredFile(input: {
  /** `/uploads/default/original/1X/<sha1>.<ext>` — the value of `uploads.url`. */
  url: string;
  /** `uploads.original_filename`, when the caller resolved the row. */
  filename?: string | null;
  /** `uploads.content_type`, when the caller resolved the row. */
  contentType?: string | null;
}): Promise<StoredFile | null> {
  const key = keyForUrl(input.url);
  if (!key || !isSafeKey(key)) return null;

  const object = await uploadStore().get(key);
  if (!object) return null;

  const chunks: Buffer[] = [];
  for await (const chunk of object.body) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string));
  }

  return {
    data: Buffer.concat(chunks),
    /**
     * The ROW's content type wins over the store's when the caller has it. The
     * local driver infers from the extension and S3 reports whatever was set
     * at PUT time; `uploads.content_type` is what the upload route validated
     * and what every other surface reports, so it is the one answer.
     */
    contentType: input.contentType ?? object.contentType,
    filename: input.filename?.trim() || key.split("/").pop() || "fil",
  };
}
