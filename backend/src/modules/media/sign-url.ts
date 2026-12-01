import { signWithKeyId, verifyWithKeyId } from "../../crypto/keys.ts";
import { config } from "../../config.ts";
import { isVariant, variantSize } from "./variants.ts";

/**
 * THE /api/v1 MEDIA URL — D16's signed, hour-rounded, session-free address
 *
 *     public tier      /api/v1/media/<id>/<rendition>
 *     protected tier   /api/v1/media/<id>/<rendition>?exp=<unix>&sig=<b64url>
 *
 * WHY A SIGNATURE AND NOT A SESSION. D16, in one line: an `<Image>` in React
 * Native does not carry an `Authorization` header, and a `<img>` in an email
 * carries no cookie the sender controls. A URL that carries its own credential
 * is the only shape that works in both — and it is what lets a CDN in front of
 * this service serve protected media at all, because the CDN can compare a
 * string without evaluating `src/db/visibility.ts`.
 *
 * DIVERGENCE FROM SPEC §2.9, RECORDED DELIBERATELY (orchestrator ruling R1)
 * §2.9 writes the byte route as `GET /media/{sha1}/{rendition}.{ext}`. This is
 * `GET /media/{id}/{rendition}`, id-addressed and with no extension segment.
 *
 * The sha1 form would require every wire URL to carry `sha1` AND `extension`,
 * which means joining `uploads` into the TWELVE repository files that today
 * select only `avatarUploadId` — 39 call sites across auth, content,
 * discovery, dms, documents, events, groups, notifications, reactions,
 * sessions, uploads and users. The id form preserves every property D16
 * actually names: an `<Image>` with no header, byte-identical per hour,
 * CDN-cacheable, 404 on a bad signature. It also inherits the argument
 * `src/modules/media/url.ts` already makes for `/theta/media/<id>` (cutover
 * blocker F-1): a URL that names a ROW cannot encode where the bytes live.
 *
 * Dropping `.{ext}` follows from the same choice and closes a hole rather than
 * opening one: the extension is NOT inside the MAC, so a URL that carried one
 * would have to be checked against the resolved row's extension or it becomes
 * a cache-poisoning surface — two addresses, one object, different
 * `Content-Type`. With no extension segment there is nothing to disagree.
 * Quirk S0-13 is the sibling divergence on rendition NAMES.
 *
 * WHAT IS SIGNED
 *
 *     sig = <kid> "." base64url(HMAC-SHA256(purposeKey("media-url", kid),
 *                                  "mediav1:<id>:<rendition>:<exp>"))
 *
 *   (src/crypto/keys.ts — the key id lets a rotation keep open URLs valid)
 *
 *   id         or a token for a public avatar would fetch a DM attachment.
 *   rendition  or a token for a 48px thumbnail would fetch the full-resolution
 *              original, which for a scanned document is the whole document.
 *   exp        because a credential with no end is a credential forever.
 *
 * THE PREFIX IS `mediav1:` AND `modules/media/signing.ts` USES `media:`. Two
 * signing schemes coexist through the port — that one is the 30-day email
 * token, unrounded, carried as `?t=` — and the distinct payload prefix is what
 * makes a token minted for one scheme incapable of verifying against the
 * other. (Both now also have their own purpose keys.) Do not merge them
 * without re-reading `test/media.test.ts`'s "authorize one upload at one
 * variant, and nothing else".
 *
 * HOUR ROUNDING. `exp = (floor(now / window) + 2) * window` — the SECOND
 * boundary after the window this instant falls in. Every viewer inside the
 * same window gets a byte-identical URL — that is the whole point, it is what
 * keeps the browser image cache and the CDN working — and going two boundaries
 * out leaves the URL between one and two windows of life. Rounding to the
 * current hour instead would hand out a URL with one second left at 10:59:59.
 * See `MEDIA_SIGNED_WINDOW_SECONDS`.
 */

/** The path prefix. The routes and this builder share this one constant. */
export const MEDIA_V1_PREFIX = "/api/v1/media";

/**
 * A MEDIA URL, AS A THING A READER CAN FIND IN A BLOB OF JSON.
 *
 * `mediaUrlV1` writes exactly one shape — `/api/v1/media/<id>/<variant>`, plus
 * `?exp=<unix>&sig=<base64url>` when the tier is protected — and
 * `src/http/state.ts` has to recognise it inside a SERIALIZED DOCUMENT rather
 * than in a field it was handed, for two purposes: to learn what deadline a
 * `?ifChanged=` response carries, and to REDACT the credential before hashing
 * the document so that re-minting a signature does not, by itself, move a poll
 * token.
 *
 * THE CREDENTIAL IS OPTIONAL IN THE PATTERN, AND THAT IS THE POINT. Both tiers
 * have to be findable, because the two answer different questions: a signed URL
 * says WHEN this payload dies, while a bare one says the payload depends on a
 * tier that a group's privacy switch can change underneath it (OSO-415). A
 * pattern that matched only the signed form made the second question
 * unaskable.
 *
 * IT IS ANCHORED ON THE PATH, NOT ON `exp=` ALONE, and that matters: a post
 * body is attacker-controlled text that can contain any string at all. Pairing
 * the anchor with `verifyMediaSignature` at the reading end (see
 * `http/state.ts#mediaDeadline`) is what stops a member pasting `…?exp=1&sig=x`
 * into a post and giving every viewer of that feed a token that is stale the
 * moment it is minted — i.e. a conditional read that never hits again.
 *
 * The four groups are (id, variant, exp, sig); the last two are `undefined`
 * for a public-tier URL. `matchAll`/`replace` both clone the regex, so the `g`
 * flag's `lastIndex` is not shared state.
 */
export const MEDIA_URL_PATTERN =
  /\/api\/v1\/media\/(\d+)\/([A-Za-z0-9_-]+)(?:\?exp=(\d{1,15})&sig=([A-Za-z0-9_.-]+))?/g;

/**
 * THE WIRE'S RENDITION VOCABULARY -> THE STORE'S VARIANT ALLOWLIST.
 *
 * §1.11 fixes the wire keys at `{thumb, grid}` (OSO-922 added `display`); `modules/media/variants.ts`
 * ships `thumb` (128 px) and `card` (512 px) and has no `grid`. That gap is
 * quirk S0-13, argued on F-6 grounds — the allowlist's CLOSURE is the fix, and
 * every extra name is another stored rendition per upload.
 *
 * This map is the ONLY thing that knows the mapping. The wire keeps saying
 * `grid`, the URL says `card`, and neither the serializers nor the byte route
 * restate the correspondence. Changing what `grid` renders at is a change to
 * one line here plus one number in `variants.ts`.
 */
const RENDITION_VARIANTS = {
  full: "full",
  thumb: "thumb",
  grid: "card",
  // The lightbox (OSO-922): a 2048 px ceiling instead of the original bytes.
  display: "cover",
} as const;

export type Rendition = keyof typeof RENDITION_VARIANTS;

/**
 * What `renditions.display` points at (OSO-922): the capped copy, or `full`
 * where the copy is worse than the original. A GIF or WebP may be animated and
 * variants render one frame; an image of unknown size cannot be judged; and a
 * tall screenshot capped on its LONG edge would end up less WIDE than a portrait
 * phone screen draws it (1290 px, iPhone Pro Max).
 */
export function displayRendition(
  extension: string | null,
  width: number | null,
  height: number | null,
): Rendition {
  if (extension === "gif" || extension === "webp" || !width || !height) return "full";
  const cap = variantSize(RENDITION_VARIANTS.display) as number;
  return (width * cap) / Math.max(width, height) >= 1290 ? "display" : "full";
}

/** The variant name a wire rendition resolves to. */
export function variantForRendition(rendition: Rendition): string {
  return RENDITION_VARIANTS[rendition];
}

/**
 * THE INVERSE, and it exists for exactly one caller class: a stored string.
 *
 * `reactions.custom_emoji_url` and its two siblings are COLUMNS holding a
 * `/theta/media/<id>` URL minted at reaction time. Nothing can re-mint them —
 * the rows are written and migrated rows predate this surface entirely — so
 * the only way those stop being a countdown is to parse the stored string back
 * to (id, rendition) and rebuild it here. `modules/media/relocate.ts` is that
 * caller and it is the only one; the mapping still lives in exactly one place.
 *
 * `null` for a variant with no wire name (`s48` and the rest of the avatar
 * family), because a caller that cannot name the rendition cannot sign for it.
 */
export function renditionForVariant(variant: string): Rendition | null {
  for (const [rendition, name] of Object.entries(RENDITION_VARIANTS)) {
    if (name === variant) return rendition as Rendition;
  }
  return null;
}

/** The wire renditions, for the query schema on `GET /uploads/{id}/content`. */
export const RENDITIONS = Object.keys(RENDITION_VARIANTS) as [
  Rendition,
  ...Rendition[],
];

/* ------------------------------------------------------------- the signing */

function payload(id: number, variant: string, expiresAt: number): string {
  return `mediav1:${id}:${variant}:${expiresAt}`;
}


/**
 * The expiry every URL minted in this window shares.
 *
 * Exported because the tests assert the byte-identity property directly, and
 * because a caller that needs to know when its URLs die (a mail template
 * choosing a lifetime) should read it rather than recompute the arithmetic.
 *
 * IT IS `floor(s/W) + 2`, NOT `ceil((s + W)/W)` — AND THE TWO DIFFER ON EXACTLY
 * ONE SECOND PER WINDOW
 * The two forms agree everywhere except when `W` divides `s` — the FIRST
 * second of a window — where `ceil((s + W)/W)*W` is `s + W`: one boundary out,
 * not two. That one second broke both properties this function exists for:
 *
 *   * BYTE-IDENTITY. A URL minted at 10:00:00 carried `exp=11:00:00` while
 *     every other URL minted in the same window carried `exp=12:00:00`. Two
 *     addresses for one object inside one window is a cache miss on every
 *     surface the rounding exists to serve, and the URL died an hour early.
 *   * "`exp` IS TWO BOUNDARIES OUT", which is the premise `http/state.ts`'s
 *     `refreshLead` states its ceiling theorem on: `lead <= window - 1` only
 *     puts the refresh instant in a LATER window than the mint if life at mint
 *     exceeds one window. At `s % W == 0` life was exactly `W`, so a token
 *     minted there could declare itself stale one second later — a client
 *     handed a full document and told to re-read it on its very next poll.
 *
 * At the 3600 s default that is one second in 3600 and it reads as a rarity.
 * At the two-second window `test/api-v1-media-urls.test.ts` polls under it is
 * every OTHER second, which is what made "an immediate poll is still a hit"
 * fail on roughly one CI run in eight.
 *
 * Life at mint is now `(W, 2W]` rather than `[W, 2W)`. Callers that bound the
 * worst case at `2W` (`http/state.ts`'s deadline arithmetic, `serve.ts`'s
 * `privateCacheFor`) are unaffected; the floor is what moved.
 */
export function signatureExpiry(now: number = Date.now()): number {
  const window = config().MEDIA_SIGNED_WINDOW_SECONDS;
  const seconds = Math.floor(now / 1000);
  return (Math.floor(seconds / window) + 2) * window;
}

/**
 * A media URL for one upload at one rendition.
 *
 * `isPublic` comes from `mediaRepo.publicTierFor` — a BATCHED query, never a
 * per-row one — and it decides only whether the signature is attached. A
 * public URL is unsigned and immutable; a protected one carries `?exp=&sig=`.
 * Guessing the tier from something else (the group's privacy the assembler
 * happens to hold) would be a second statement of a rule `src/data/media.ts`
 * exists to state once.
 */
export function mediaUrlV1(
  uploadId: number,
  rendition: Rendition,
  isPublic: boolean,
): string {
  return mediaUrlV1Variant(uploadId, variantForRendition(rendition), isPublic);
}

/**
 * THE SAME URL, ADDRESSED BY VARIANT INSTEAD OF BY WIRE RENDITION.
 *
 * `Rendition` is a PUBLIC CONTRACT — `RENDITIONS` is `Object.keys` of the map
 * above, it feeds `z.enum(RENDITIONS)` on the `?rendition=` querystring of
 * `GET /uploads/{id}/content` (`routes/v1/uploads.ts`), and it is in
 * `openapi.json` and the generated client as `"full" | "thumb" | "grid" | "display"`.
 * `variants.ts`'s allowlist is an INTERNAL one, and it is larger: thirteen
 * avatar sizes have no wire name and want none.
 *
 * So a serializer that needs to name a variant by its store name — the four
 * cover call sites, which want `cover` — calls this. `cover` also has a wire
 * name now (`display`, OSO-922), but a cover URL is an opaque signed string no
 * client parses, so those call sites keep saying what they mean: `cover`.
 *
 * There is no new mechanism here: `verifyMediaSignature` has always checked the
 * signature against THE VARIANT THE PATH NAMES, and an unknown variant 404s in
 * `routes/v1/media.ts` before the database is touched.
 */
export function mediaUrlV1Variant(
  uploadId: number,
  variant: string,
  isPublic: boolean,
): string {
  const path = `${MEDIA_V1_PREFIX}/${uploadId}/${variant}`;
  if (isPublic) return path;
  const exp = signatureExpiry();
  return `${path}?exp=${exp}&sig=${signWithKeyId("media-url", payload(uploadId, variant, exp))}`;
}

/** Same, for a nullable reference. `null` in, `null` out. */
export function mediaUrlV1OrNull(
  uploadId: number | null | undefined,
  rendition: Rendition,
  isPublic: boolean,
): string | null {
  if (uploadId == null) return null;
  return mediaUrlV1(uploadId, rendition, isPublic);
}

/** `mediaUrlV1Variant`, for a nullable reference. `null` in, `null` out. */
export function mediaUrlV1VariantOrNull(
  uploadId: number | null | undefined,
  variant: string,
  isPublic: boolean,
): string | null {
  if (uploadId == null) return null;
  return mediaUrlV1Variant(uploadId, variant, isPublic);
}

/**
 * Verify a signature against the id and the VARIANT THE PATH NAMES.
 *
 * Constant-time: the signature is the only secret, and a length-leaking or
 * early-exiting compare is how these get forged. Lengths are compared first
 * because `timingSafeEqual` throws on a mismatch and a throw is itself a
 * timing signal — but the length of a base64url SHA-256 is public.
 *
 * A FAILURE IS A 404 AT THE CALL SITE, never a 403 and never a distinct code
 * for "expired" versus "forged". A status that told the difference would
 * confirm that an upload exists at that id, which is precisely the fact a
 * secret group's image must not disclose (§1.11, D7).
 */
export function verifyMediaSignature(
  uploadId: number,
  variant: string,
  exp: number,
  signature: string,
): boolean {
  if (!isVariant(variant)) return false;
  if (!Number.isSafeInteger(exp) || exp <= 0) return false;
  if (exp <= Math.floor(Date.now() / 1000)) return false;

  return verifyWithKeyId("media-url", payload(uploadId, variant, exp), signature);
}

/* ------------------------------------------------------- letter avatars */

/**
 * `GET /api/v1/media/letter-avatars/{letter}/{colourIndex}/{size}.png`.
 *
 * THE SPEC DOES NOT COVER THIS AND ITS ABSENCE IS A REAL HOLE. §1.11 makes
 * `avatar: {small, medium, large}` a concrete object of three URLs, and
 * roughly half the user base has no `avatar_upload_id` — for them
 * `http/serialize.ts#avatarObject` has always emitted
 * `/letter_avatar_proxy/v4/letter/<x>/<size>.png`, which §2.14 deletes along
 * with the rest of `/theta/*` at Step 4. Without a v1 home, every pictureless
 * member ends that step with three dead URLs.
 *
 * The alternative — make `avatar` nullable and let each client draw its own
 * initials, which `components/ui/Avatar.tsx` already half-does by sniffing the
 * string "letter_avatar" out of the URL — breaks notification email and the
 * Expo app, neither of which has that check. So it gets a route.
 *
 * NOTHING TO AUTHORIZE: the image is a pure function of the letter, the
 * colour and the size in the URL and touches no upload and no row.
 */
export function letterAvatarUrl(letter: string, colourIndex: number, size: number): string {
  // OSO-949: the colour is the NAME's (the clients' hash), and a letter alone
  // cannot carry it, so it rides in the URL. The four-segment legacy form
  // stays served for the URLs already sitting in mailboxes.
  return `${MEDIA_V1_PREFIX}/letter-avatars/${encodeURIComponent(letter)}/${colourIndex}/${size}.png`;
}

/** `GET /api/v1/media/deleted-person-avatars/{size}.png` — a deleted account's face. */
export function deletedPersonAvatarUrl(size: number): string {
  return `${MEDIA_V1_PREFIX}/deleted-person-avatars/${size}.png`;
}

/* -------------------------------------------- conversation composites */

/**
 * `GET /api/v1/media/group-avatars/{a}/{b}/{size}.png?sig=` — two faces as one
 * picture, a group conversation's avatar (OSO-949). `a` and `b` are FACE
 * TOKENS (`http/serialize.ts#faceToken`): a photo's upload id, or `N.3` — a
 * letter and its colour — so the URL changes whenever a face does and the
 * bytes behind one URL never do.
 *
 * SIGNED, WITH NO EXPIRY, AND NOT FOR PRIVACY. Every face it can draw is public
 * already. The signature closes the KEY SPACE: unsigned, any pair of the ~1,700
 * letter tokens at any size is a fresh unauthenticated `sharp` composite, the
 * CPU amplifier `letter-avatar.ts` closed its alphabet to stop. Signed, only
 * pairs this server minted render. No `exp`, because the URL goes into push
 * notifications and inbox caches that outlive any hour, and nothing it guards
 * goes stale — a replaced photo is refused by the route itself.
 */
export function groupAvatarUrl(a: string, b: string, size: number): string {
  const path = `${MEDIA_V1_PREFIX}/group-avatars/${encodeURIComponent(a)}/${encodeURIComponent(b)}/${size}.png`;
  return `${path}?sig=${signWithKeyId("group-avatar-url", `${a}\n${b}\n${size}`)}`;
}

export function verifyGroupAvatarSignature(a: string, b: string, size: number, sig: string): boolean {
  return verifyWithKeyId("group-avatar-url", `${a}\n${b}\n${size}`, sig);
}

/* ------------------------------------------------- bunny video delivery */

/**
 * THE BUNNY VIDEO RENDITIONS — OSO-645 V7, fase 2.
 *
 * A `host=bunny` video is not served by the variant machinery above: its bytes
 * live on Bunny's CDN, and `routes/v1/bunny-media.ts` proxies the HLS playlist
 * and 302s the MP4 and poster. These three names are what a bunny video's
 * attachment carries, and they are signed with the SAME hour-rounded expiry as
 * the image variants — so every viewer in a window shares a URL and the CDN in
 * front of the API can cache the playlist response.
 *
 *   hls     the adaptive playlist. `<video>`/hls.js loads it; the proxy
 *           rewrites it so segments come straight from Bunny.
 *   mp4     the single-file fallback (V8's last resort).
 *   poster  the still.
 *
 * A DISTINCT PAYLOAD PREFIX, `bunnyv1:`, for the reason `mediav1:` and `media:`
 * are distinct (see the top of this file): a token minted for one scheme must
 * not verify against another — and each has its own purpose key besides. And a
 * closed set of three names, checked on the way in, so this is not a second
 * F-6 — `verifyBunnySignature` refuses anything else before a row is touched.
 */
export const BUNNY_RENDITIONS = ["hls", "mp4", "poster"] as const;
export type BunnyRendition = (typeof BUNNY_RENDITIONS)[number];

/** The path segment each rendition is served under. `hls` is a directory. */
const BUNNY_RENDITION_PATH: Record<BunnyRendition, string> = {
  hls: "hls",
  mp4: "mp4",
  poster: "poster.jpg",
};

function bunnyPayload(id: number, rendition: BunnyRendition, exp: number): string {
  return `bunnyv1:${id}:${rendition}:${exp}`;
}

/**
 * A bunny video's rendition URL. Public tier is unsigned and immutable; a
 * protected one carries `?exp=&sig=`, exactly like `mediaUrlV1Variant`.
 */
export function bunnyMediaUrl(
  uploadId: number,
  rendition: BunnyRendition,
  isPublic: boolean,
): string {
  const path = `${MEDIA_V1_PREFIX}/${uploadId}/${BUNNY_RENDITION_PATH[rendition]}`;
  if (isPublic) return path;
  const exp = signatureExpiry();
  return `${path}?exp=${exp}&sig=${signWithKeyId("bunny-url", bunnyPayload(uploadId, rendition, exp))}`;
}

/**
 * Verify a bunny rendition signature — constant-time, and a bad one is a 404 at
 * the call site (never a 403), the same rule `verifyMediaSignature` follows and
 * for the same D7 reason.
 */
export function verifyBunnySignature(
  uploadId: number,
  rendition: string,
  exp: number,
  signature: string,
): boolean {
  if (!(BUNNY_RENDITIONS as readonly string[]).includes(rendition)) return false;
  if (!Number.isSafeInteger(exp) || exp <= 0) return false;
  if (exp <= Math.floor(Date.now() / 1000)) return false;

  return verifyWithKeyId(
    "bunny-url",
    bunnyPayload(uploadId, rendition as BunnyRendition, exp),
    signature,
  );
}
