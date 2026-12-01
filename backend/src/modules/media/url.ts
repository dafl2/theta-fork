import { DEFAULT_VARIANT, variantForSize } from "./variants.ts";

/**
 * THE MEDIA URL BUILDER — the only thing allowed to name an upload on the wire
 *
 * THE SCHEME
 *
 *     /theta/media/<upload id>              the original bytes
 *     /theta/media/<upload id>/<variant>    a named rendition
 *
 * and nothing else. `next-app/next.config.ts` already rewrites `/theta/:path*`
 * to this service (line 12), so the whole scheme is reachable from the
 * frontend with NO frontend change — which is the contract.
 *
 * WHY AN ID AND NOT A PATH (cutover blocker F-1)
 * The URL used to BE the storage path. `src/etl/loaders/identity.ts` copies the
 * source `uploads.url` verbatim, stage writes
 * `/uploads/default/original/1X/<sha>.ext`, and production writes
 * `//theta-seaweedfs-filer:8333/theta/original/1X/<sha>.png` — a cluster-
 * internal hostname the key parser returns `null` for. Every migrated image
 * would have 404'd at cutover, and stage could never have shown it.
 *
 * A URL that names a ROW cannot have that bug. Where the bytes live is
 * answered server-side, at request time, by the configured driver; the URL
 * survives a store migration, a CDN change and a filer rename untouched.
 *
 * "OPAQUE" MEANS OPAQUE ABOUT STORAGE, NOT UNGUESSABLE
 * The id is the plain decimal `uploads.id`. It is enumerable, deliberately:
 * the endpoint AUTHORIZES every request (see `access.ts`), so walking the id
 * space returns exactly the media the walker was already entitled to. Hashing
 * or encrypting the id would add a secret to rotate, a second failure mode,
 * and nothing an attacker cannot get by scrolling the site. The unguessable
 * sha1 URL was the OLD design's only access control, and replacing it with a
 * real predicate is the point of this feature — reintroducing obscurity
 * alongside it would just make the predicate harder to test.
 *
 * WHY THIS IS NOT ABSOLUTISED TO A CDN
 * `uploadUrl()` used to rewrite a path to `UPLOADS_PUBLIC_BASE_URL` so the
 * browser fetched bytes straight from the CDN. A media URL must NOT do that:
 * the CDN cannot evaluate the visibility predicate. The CDN hop is still there
 * — the endpoint 302s to it for PUBLIC-tier media, with immutable caching on
 * the redirect so the CDN and the browser both cache the redirect itself. The
 * cost is one extra round trip on a cold cache; the gain is that a private
 * group's image is no longer world-readable.
 */

/**
 * STEP 4 HAS RUN. THE PREFIX IS NOW A STORED ENCODING, NOT AN ADDRESS
 * `GET /theta/media/:id[/:variant]` IS DELETED. `mediaUrl()` survives it, and
 * a reader who finds that surprising should read this paragraph before
 * deleting it: the string is still WRITTEN — `data/reactions.ts#customEmojiMap`
 * mints one at reaction time and it is stored in
 * `reactions.custom_emoji_url` and its two siblings — but it is never SERVED.
 * `modules/media/relocate.ts` parses it back to (id, rendition) and rebuilds it
 * on the v1 builder before anything reaches a wire. It is a canonical internal
 * encoding of "upload N at variant V", which is exactly what `parseMediaUrl`
 * needs it to be, and it is the reason a migrated row and a row written today
 * relocate identically.
 *
 * IT IS NOT GOING TO BE RETIRED. The alternative was to have those three
 * columns carry an upload id — quirk Q13's `custom_emoji_id` FK — and OSO-469
 * decided against it on 2026-08-27, once the reaping job that was the only
 * argument for it was cancelled (OSO-496). The snapshot stays as shipped, so
 * this prefix stays as the encoding it is written in. `drizzle/0034` is the
 * migration that follows from that: it brings the pre-cutover rows INTO this
 * form rather than out of it.
 *
 * WHY NO COMPATIBILITY REDIRECT WAS ADDED WHEN THE ROUTE WENT
 * The
 * completeness audit asked whether the URLs ALREADY IN THE WORLD need a
 * compatibility redirect to `/api/v1/media`, the way `src/routes/uploads.ts`
 * argues for its own legacy paths. THEY DO NOT, and the argument is an
 * enumeration of who holds one rather than an assertion:
 *
 *   EMAIL — the class the legacy `/uploads/*` case rests on — HOLDS NONE.
 *   The 30-day `?t=` token over this prefix was minted by
 *   `modules/media/signing.ts#signedMediaUrl()`, which had NO production
 *   caller: no template in `src/modules/mail` contains an `<img>` at all. Step
 *   4 deleted that module along with the route, because with the route gone it
 *   had no caller anywhere. There is no sent mail with one of these URLs in
 *   it, so there was nothing for a redirect to save.
 *
 *   STORED COLUMNS DO hold them — `reactions.custom_emoji_url` and its two
 *   siblings, including every migrated row — and a redirect would have been
 *   the WRONG fix for those: the string is ours, it is read back by our own
 *   serializers, and it can be relocated at the point of use with no extra hop
 *   and no second authorization. `modules/media/relocate.ts` does exactly that,
 *   which is why `parseMediaUrl` below finally has a caller.
 *
 *   BROWSER AND CDN CACHES hold them, put there by the `/theta/*` frontend that
 *   the SAME step deleted. The worst case is one stale image until the next
 *   render, at which point the page is built from `/api/v1` URLs. A redirect
 *   would not shorten that window, because the page holding the old URL is
 *   gone too.
 *
 * A REDIRECT WOULD ALSO HAVE BEEN A CREDENTIAL MINT. A 302 from here to a
 * signed `/api/v1/media` URL hands out a bearer token good for up to two
 * windows, so it would have to evaluate the same predicate the byte route does
 * — a second authorization surface, for a population of zero holders.
 *
 * Recorded so the next reader does not have to re-derive it: this is an
 * ACCEPTED, ENUMERATED breakage, not an unexamined one.
 */

/**
 * The path prefix. It no longer addresses a route — see the note above — and
 * is now the leading token of the STORED encoding that `parseMediaUrl` and
 * `modules/media/relocate.ts` read back.
 */
export const MEDIA_PREFIX = "/theta/media";

/** The minimum an upload row has to expose to be addressable. */
export interface MediaRef {
  id: number;
}

/**
 * A media URL for an upload row.
 *
 * `variant` defaults to the original. Pass a name from
 * `src/modules/media/variants.ts`; passing anything else produces a URL that
 * 404s, which is why the parameter is typed against the allowlist's names
 * rather than `string` at every call site that can manage it.
 */
export function mediaUrl(
  upload: MediaRef | number,
  variant: string = DEFAULT_VARIANT,
): string {
  const id = typeof upload === "number" ? upload : upload.id;
  return variant === DEFAULT_VARIANT
    ? `${MEDIA_PREFIX}/${id}`
    : `${MEDIA_PREFIX}/${id}/${variant}`;
}

/** Same, for a nullable reference. `null` in, `null` out. */
export function mediaUrlOrNull(
  upload: MediaRef | number | null | undefined,
  variant: string = DEFAULT_VARIANT,
): string | null {
  if (upload == null) return null;
  return mediaUrl(upload, variant);
}

/** A media URL at a pixel size. Throws for a size outside the allowlist. */
export function mediaUrlAtSize(upload: MediaRef | number, size: number): string {
  return mediaUrl(upload, variantForSize(size));
}

/**
 * Parse a media URL back to its parts. `null` for anything that is not one.
 *
 * ITS ONE CALLER IS `modules/media/relocate.ts`. The comment that stood here
 * claimed "the compatibility layer uses it; so does the token verifier", and
 * neither was true — it had no callers at all. What it is actually for is the
 * three COLUMNS that hold a media URL as a string
 * (`reactions.custom_emoji_url` and its two siblings): a stored `/theta/media`
 * address cannot be re-minted from an upload id nobody wrote down, so it is
 * parsed back to the row it names and rebuilt on the `/api/v1` builder on the
 * way out.
 */
export function parseMediaUrl(
  url: string,
): { id: number; variant: string } | null {
  const match = new RegExp(`^${MEDIA_PREFIX}/(\\d+)(?:/([a-z0-9]+))?$`).exec(url);
  if (!match) return null;
  return { id: Number(match[1]), variant: match[2] ?? DEFAULT_VARIANT };
}

/**
 * FOR THE ETL — the canonical value of `uploads.url`
 *
 * `src/etl/loaders/identity.ts` no longer copies the source `uploads.url`; it
 * writes THIS. A pure function of the content hash and the extension, so it is
 * identical under both storage drivers and carries no hostname, no bucket, no
 * scheme and no CDN — exactly the property whose absence is blocker F-1.
 *
 * DEFINED IN `../uploads/store.ts`, beside `originalKey` and `urlForKey` it is
 * composed from, and re-exported here so the media scheme documents its own
 * counterpart. The ETL imports it from the store directly.
 *
 *   canonicalStorageUrl({ sha1: "abc…", extension: "png" })
 *     -> "/uploads/default/original/1X/abc….png"
 *
 * NOTE WHAT THIS IS NOT. It is not what goes on the wire — `mediaUrl()` is.
 * `uploads.url` is an internal storage pointer that only
 * `src/modules/uploads/store.ts` and the legacy compatibility routes read.
 * Migrated rows keep resolving because the ETL also has to copy the BYTES to
 * this key; where the source stored them is the ETL's problem and not the
 * serving layer's, which is the whole point of the split.
 */
export { canonicalStorageUrl } from "../uploads/store.ts";
