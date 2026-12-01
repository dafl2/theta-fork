/**
 * THE VARIANT ALLOWLIST — a closed set, and that is the entire feature.
 *
 * WHAT THIS FIXES (cutover blocker F-6). `src/routes/uploads.ts` accepted any
 * size from 8 to 4096 as a path segment, with no session, and GENERATED AND
 * STORED a rendition on every miss. That is ~4,000 possible renderings per
 * upload, each one a sharp decode plus a store write, reachable by an
 * unauthenticated GET. One `for i in {8..4096}` against one image is 4,000
 * resizes and 4,000 stored objects; against a hundred images it is a disk.
 *
 * The fix is not a rate limit. It is that A CALLER CANNOT CHOOSE A SIZE. The
 * set below is the whole vocabulary, it is closed, and an unknown name 404s.
 *
 * WHY THESE NAMES AND THESE NUMBERS
 * `full` and the two semantic names are what serializers ask for:
 *
 *   full    the original bytes, no resize. Also what a download link wants.
 *   thumb   128 px. Feed thumbnails and anything list-shaped.
 *   card    512 px. `src/routes/groups.ts` already asks for exactly 512 for
 *           group gallery thumbnails; this is that call site, named.
 *   cover   2048 px. Group, profile and event covers — see COVER_VARIANT.
 *
 * The `s<N>` family exists because of ONE contract detail that cannot be
 * negotiated away: `avatar_template` is a string with a literal `{size}` in it
 * and the FRONTEND substitutes an integer into it (~20 call sites, e.g.
 * `SiteHeader.tsx:109`, `beskeder/participants.ts#avatarAt`). So the endpoint
 * has to accept a numeric family — but a CLOSED one. Every integer the
 * frontend actually substitutes today is in the list:
 *
 *   24   ParticipantPicker.tsx:70
 *   32   (one call site)
 *   40   (one call site)
 *   48   avatarAt()'s default — 12 call sites, the common case
 *   80   PostComposer.tsx:308
 *   90   AUTHOR_AVATAR_SIZE in src/modules/content/serialize.ts
 *
 * 64, 96, 120, 128, 240 and 512 are added on top as headroom for the obvious
 * 2x-DPR variants of those, because a 404 here is a visibly broken avatar and
 * the cost of a listed-but-unused name is zero. THIRTEEN renditions per upload
 * is the worst case now, against four thousand before.
 *
 * SNAPPING, AND WHERE IT APPLIES. The new endpoint 404s an unknown variant —
 * that is the contract and it should be loud. The LEGACY paths cannot afford
 * to be loud: `/user_avatar/57/12.png` is sitting in browser caches and in
 * already-sent mail, and 57 is not in the list. Those paths therefore SNAP to
 * the nearest allowed size (`snapToAllowedSize`), which bounds the rendering
 * set just as tightly while never breaking a URL that used to work.
 */

/** The size a variant renders at, `null` for the original bytes, the
 *  literal "poster": a JPEG still written by the transcode job, never
 *  rendered on demand (media-pipeline §3.6), or a cover's square. */
export type VariantSize = number | null | "poster" | SquareSize;

/**
 * A COVER'S SQUARE (OSO-1429): `side` px each way, cut from where the upload's
 * own `squareAt` says (the centre when it says nothing). The position is the
 * UPLOAD's, set with the bytes and never changed, so the name stays closed:
 * two names, and still one rendition each per upload.
 */
export type SquareSize = { square: number };

/** The square at 1x and 2x: drawn 32-48 px in a list row, the sidebar, a hit. */
export const SQUARE_VARIANT = "sq96";
export const SQUARE_VARIANT_2X = "sq192";
/** Both squares, for the reaper, which deletes every key an upload can have. */
export const SQUARE_SIZES: readonly SquareSize[] = [{ square: 96 }, { square: 192 }];

/**
 * THE ONE NAME THAT IS NOT A SIZE — media-pipeline §3.6.
 *
 * Every other entry below answers a request by resizing the original on the
 * spot. This one cannot: it is a frame out of an MP4, and the only thing that
 * can produce it is the transcode job, which has already run by the time
 * anybody asks. So the object is either in the store or it is not, and a miss
 * 404s rather than rendering — which is what keeps F-6 closed even though the
 * allowlist just grew.
 */
export const POSTER_VARIANT = "poster";

// 256 is here for the /api/v1 `avatar: {small, medium, large}` object, which
// spec §1.11 fixes at 48/96/256. The other twelve are the sizes the `{size}`
// template's live call sites substitute; nothing renders at 256 today, and the
// alternative — serving `large` at 240 and calling it 256 — would put a lie in
// the contract to save one entry in a list.
const AVATAR_SIZES = [
  24, 32, 40, 48, 64, 80, 90, 96, 120, 128, 240, 256, 512,
] as const;

/**
 * THE COVER RENDITION, AND WHY 2048.
 *
 * Every cover surface — group header and cards, the profile page and its hover
 * card, event cards and the event page — used to serialize `full`, THE ORIGINAL
 * BYTES. That was survivable only by coincidence: `UPLOADS_MAX_IMAGE_DIMENSION`
 * is 0 (no cap at upload, decided by the product owner), and the only thing
 * keeping a 12 MP phone photo out of an `h-32` strip was that covers happened
 * to come from `ImageCropper`. Nothing in the group- or profile-update path
 * requires that: any id from a successful `POST /uploads` is accepted, and the
 * API is public. A cropper that behaves is not an access control, so the
 * ceiling belongs here, on the serving side, where it can be enforced.
 *
 * 2048 because the widest surface a cover is ever painted into is the group
 * header at the full width of the main column: `max-w-[1400px]`, less `w-72`
 * for the sidebar, less `gap-4`, less `sm:px-4` on both sides
 * (`next-app/app/grupper/layout.tsx:18`) = 1064 CSS px. At 2x DPR that is
 * 2128 device px; 2048 is 4% short of it, which is nothing in a decorative
 * banner, and the next step up is bytes nobody sees. Every other cover surface
 * (event cards at `h-40 sm:h-48`, group cards at `h-32`, the 40 and 48 px
 * sidebar squares) is far smaller.
 *
 * ── KEEP THIS EQUAL TO `desiredSize` IN `next-app/components/ImageCropper.tsx`
 * (OSO-436, PR #132), which exports a cover at 2048 x 682 JPEG q0.9. The two
 * numbers are the same number for the same reason, in two files that cannot
 * import from each other — a browser component and a server module.
 *
 * THE COUPLING IS SOFT IN BOTH DIRECTIONS, and saying so is the point:
 * cropper above this means the variant downscales (correct, mildly wasteful on
 * the way in); cropper below it means `withoutEnlargement` passes the bytes
 * straight through (correct, no upscale). Neither breaks anything. It is a
 * number to keep tidy, not an invariant to defend — which is why it is not
 * plumbed across the API boundary as a shared constant.
 *
 * It does not change what OLD covers look like. A pre-#132 cover is a
 * 560 x 186 PNG and `renderVariant` never enlarges, so its `cover` is still
 * 560 px. This slice is the ceiling, not the floor.
 */
export const COVER_VARIANT = "cover";

/**
 * THE CUSTOM EMOJI RENDITION: 144 px, animation kept. Every custom emoji on
 * the wire points here (`modules/media/relocate.ts#EMOJI_VARIANT` users).
 *
 * WHY ITS OWN NAME AND NOT `thumb`. Renditions are cached by SIZE
 * (`variantKey(sha1, size, ext)`), never re-rendered, and every size already
 * in this list renders one frame. Animating `thumb` would (a) leave every
 * one-frame `_128` already in the store frozen for good under an `immutable`
 * cache header, and (b) animate the lightbox strip, composer chips and the
 * `s128` avatar along with it. A size nobody has rendered before has neither
 * problem.
 *
 * WHY 144. The largest an emoji is drawn is the emoji-only message, ~45 CSS
 * px (`2em` jumbo); at 3x DPR that is ~134 device px. 144 is the next round
 * size above it and is not an avatar size, so it shares no cache key.
 */
export const EMOJI_VARIANT = "emoji";
export const EMOJI_SIZE = 144;
// Also the lightbox's `display` rendition (OSO-922): shrinking this shrinks it.
const COVER_SIZE = 2048;

const NAMED: ReadonlyMap<string, VariantSize> = new Map<string, VariantSize>([
  ["full", null],
  ["thumb", 128],
  ["card", 512],
  [COVER_VARIANT, COVER_SIZE],
  [EMOJI_VARIANT, EMOJI_SIZE],
  [POSTER_VARIANT, "poster"],
  [SQUARE_VARIANT, SQUARE_SIZES[0]!],
  [SQUARE_VARIANT_2X, SQUARE_SIZES[1]!],
  ...AVATAR_SIZES.map((n) => [`s${n}`, n] as [string, VariantSize]),
]);

/** Every allowed variant name, for tests and for the error surface. */
export const MEDIA_VARIANTS: readonly string[] = [...NAMED.keys()];

/** Distinct pixel sizes the allowlist can produce. Sorted ascending. */
export const ALLOWED_SIZES: readonly number[] = [
  ...new Set([...NAMED.values()].filter((v): v is number => typeof v === "number")),
].sort((a, b) => a - b);

/** The default when a request names no variant: the original. */
export const DEFAULT_VARIANT = "full";

/**
 * Resolve a variant name to a render size.
 *
 * Returns `undefined` — distinct from `null`, which means "the original" — for
 * a name that is not in the allowlist. Callers 404 on `undefined`.
 */
export function variantSize(name: string): VariantSize | undefined {
  return NAMED.has(name) ? NAMED.get(name)! : undefined;
}

/** True for a name the endpoint will serve. */
export function isVariant(name: string): boolean {
  return NAMED.has(name);
}

/**
 * The variant name for a pixel size, for the serializers that think in pixels.
 * Throws for a size that is not allowed, so a serializer asking for an
 * unrenderable size fails at the call site rather than at request time.
 */
export function variantForSize(size: number): string {
  const name = `s${size}`;
  if (!NAMED.has(name)) {
    throw new Error(
      `no media variant renders at ${size}px (allowed: ${ALLOWED_SIZES.join(", ")})`,
    );
  }
  return name;
}

/**
 * What a LEGACY size may snap to: the avatar family, and nothing else.
 *
 * `ALLOWED_SIZES` would be the obvious set and it is the wrong one, because
 * `cover` put 2048 in it. The legacy paths take a caller-chosen integer, so
 * snapping against `ALLOWED_SIZES` would mean `/uploads/…_600.png` — a string
 * anyone can type — renders a 2048 px variant where it used to render a 512 px
 * one. That is not F-6 reopening (the set is still closed and still tiny) but
 * it is a four-fold rise in the most expensive render an anonymous GET can ask
 * for, bought for a legacy URL nobody minted.
 *
 * `cover` is a NEW name. No legacy URL asks for it, so no legacy URL loses
 * anything by it not being here, and this list is byte-for-byte the behaviour
 * these paths had before the cover rendition existed.
 */
const LEGACY_SNAP_SIZES: readonly number[] = [...AVATAR_SIZES].sort((a, b) => a - b);

/**
 * The nearest legacy-snappable size at or above `size`, falling back to the
 * largest.
 *
 * Used ONLY by the legacy `/user_avatar/*` and `/uploads/*optimized*` paths —
 * see the note at the top of this file. Rounding UP rather than to the nearest
 * means a legacy URL never gets an image smaller than it asked for, so nothing
 * that used to look sharp starts looking blurry.
 */
export function snapToAllowedSize(size: number): number {
  for (const allowed of LEGACY_SNAP_SIZES) {
    if (allowed >= size) return allowed;
  }
  return LEGACY_SNAP_SIZES.at(-1)!;
}
