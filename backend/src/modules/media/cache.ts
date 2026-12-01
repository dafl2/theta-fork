import { config } from "../../config.ts";
import type { UploadRow } from "../../data/uploads.ts";

/**
 * THE PUBLIC-TIER CACHE
 *
 * The verdict lives in `src/data/media.ts` — it is a query, and queries belong
 * to the repository layer (test/chokepoint.test.ts is the teeth on that). The
 * MEMO of one particular verdict does not, so it lives here.
 */

/**
 * "Is this upload public?" does not depend on who is asking, so the answer
 * caches perfectly — and it is the answer needed by the single highest-volume
 * request on the site. A feed page is twenty avatars; without this, that is
 * twenty transactions against a pool of ten on a four-core host, which is the
 * failure mode this whole design was told to avoid.
 *
 * ONLY POSITIVES ARE CACHED. A negative would have to be re-checked per viewer
 * anyway, and caching "not public" buys nothing while doubling the ways the
 * cache can be wrong.
 *
 * THE STALENESS WINDOW IS REAL AND IS THE PRICE. A group flipped from public
 * to secret keeps serving its already-cached media for up to
 * `MEDIA_PUBLIC_CACHE_TTL_SECONDS` (default 60). Set it to 0 to pay full
 * freight for exact revocation. It is a bounded, configurable window on data
 * that was, until this feature shipped, world-readable forever.
 *
 * BUT THE 60 SECONDS BOUNDS THIS MEMO, NOT THE CACHES DOWNSTREAM OF IT
 * Read "bounded, configurable window" as the whole story and you will be
 * wrong by roughly a year. A request that lands INSIDE the window is answered
 * by the byte route with `IMMUTABLE_PUBLIC` — `public, max-age=31536000,
 * immutable` (`modules/media/serve.ts`) — so every shared cache and browser
 * that saw it has been told to keep those bytes for 31,536,000 seconds. The
 * memo expires; the CDN entry does not. (No privacy level makes a group
 * cover protected any more since OSO-932, but a cover can stop being a cover.)
 * A cover that loses its public tier therefore has a bounded window in which its cover can be RE-SERVED, and an
 * unbounded one in which an already-served copy stays served from in front of
 * this service.
 *
 * `forgetPublicMedia` below closes the first half and has no production caller
 * (it is the hook a "group privacy changed" event would call); nothing in this
 * process can close the second half at all — that is a purge against the CDN,
 * and it needs the key, which is a pure function of the content hash. Recorded
 * here rather than filed away because the next reader of this paragraph is the
 * person deciding whether 60 seconds is acceptable, and 60 seconds is not the
 * number they are actually choosing.
 */
interface CacheEntry {
  row: UploadRow;
  expiresAt: number;
}

const publicCache = new Map<number, CacheEntry>();
/** Bounded so a crawler walking the id space cannot grow it without limit. */
const CACHE_MAX = 5_000;

export function cachedPublicMedia(uploadId: number): UploadRow | null {
  const ttl = config().MEDIA_PUBLIC_CACHE_TTL_SECONDS;
  if (ttl === 0) return null;
  const hit = publicCache.get(uploadId);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) {
    publicCache.delete(uploadId);
    return null;
  }
  return hit.row;
}

export function rememberPublicMedia(row: UploadRow): void {
  const ttl = config().MEDIA_PUBLIC_CACHE_TTL_SECONDS;
  if (ttl === 0) return;
  // Plain insertion-order eviction. An LRU would need a touch on every read
  // and the entries are interchangeable — the working set is "whatever is on
  // screen", which turns over on its own.
  if (publicCache.size >= CACHE_MAX) {
    const oldest = publicCache.keys().next();
    if (!oldest.done) publicCache.delete(oldest.value);
  }
  publicCache.set(row.id, { row, expiresAt: Date.now() + ttl * 1000 });
}

/** Test helper, and the hook a future "group privacy changed" event calls. */
export function forgetPublicMedia(uploadId?: number): void {
  if (uploadId == null) {
    publicCache.clear();
    tierCache.clear();
  } else {
    publicCache.delete(uploadId);
    tierCache.delete(uploadId);
  }
}

/* ===========================================================================
 * THE PAGE-SHAPED VERSION OF THE SAME FACT
 *
 * `cachedPublicMedia` above memoises a ROW, and it is populated by the byte
 * route — the only place that has a row in hand. A SERIALIZER has none: it
 * holds twenty avatar ids and forty attachment ids and needs one bit each,
 * "sign this URL or do not". Asking the row cache would miss on every id the
 * byte route has not served yet, which on a cold process is all of them.
 *
 * So the tier gets its own memo, of the bit rather than of the row, and
 * `mediaRepo.publicTierFor` fills it one page at a time. Same TTL, same
 * justification: the verdict "the anonymous viewer may have this" does not
 * depend on who is asking, so it caches perfectly.
 *
 * ONLY POSITIVES ARE CACHED, matching the row cache above and for a sharper
 * reason here: a cached "not public" that has since become public costs
 * nothing (a signed URL serves public bytes perfectly well), while a cached
 * "public" that has since become private is the staleness window this file
 * already documents. Caching only the affirmative keeps the number of ways to
 * be wrong at one.
 */
const tierCache = new Map<number, number>();

/** `true` when a fresh PUBLIC verdict is remembered; `false` when unknown. */
export function cachedPublicTier(uploadId: number): boolean {
  const ttl = config().MEDIA_PUBLIC_CACHE_TTL_SECONDS;
  if (ttl === 0) return false;
  const expiresAt = tierCache.get(uploadId);
  if (expiresAt == null) return false;
  if (expiresAt <= Date.now()) {
    tierCache.delete(uploadId);
    return false;
  }
  return true;
}

export function rememberPublicTier(uploadId: number): void {
  const ttl = config().MEDIA_PUBLIC_CACHE_TTL_SECONDS;
  if (ttl === 0) return;
  if (tierCache.size >= CACHE_MAX) {
    const oldest = tierCache.keys().next();
    if (!oldest.done) tierCache.delete(oldest.value);
  }
  tierCache.set(uploadId, Date.now() + ttl * 1000);
}
