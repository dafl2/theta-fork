import sharp from "sharp";
import { ALLOWED_SIZES } from "../media/variants.ts";
import { GLYPH_PATHS } from "./letter-avatar-glyphs.ts";

/**
 * LETTER AVATARS — generated here, not proxied
 *
 * `src/http/serialize.ts#avatarTemplate` falls back to
 * `/letter_avatar_proxy/v4/letter/<x>/{size}.png` for every member with no
 * picture, which is most of them. In Discourse that path really was a proxy:
 * the server fetched the image from `avatars.discourse.org` and re-served it.
 *
 * Reproducing the proxy would mean a third party learns, on every page load,
 * which of our members have no profile picture — for a coloured square with a
 * letter in it. It is generated locally instead. Recorded as a divergence
 * (quirk U8), not slipped in: the OUTPUT differs from Discourse's, because
 * their palette and typeface are theirs.
 *
 * WHO SEES THESE: EVERYBODY, SINCE OSO-949. The web and the app used to draw
 * their own initials for a URL like this one (and the web, for two years,
 * failed to recognise the hyphenated spelling and fetched it anyway —
 * OSO-453). Two client renderers and this one disagreed on palette and face;
 * now the clients show this PNG and draw nothing, so email, push, web and app
 * show one picture.
 */

/**
 * THE CLIENTS' PALETTE AND THE CLIENTS' HASH (OSO-949). The web drew its own
 * initials for two years (`components/ui/Avatar.tsx#getColor`, the twelve
 * Tailwind *-500s) and the app copied it (`mobile/src/dm/Avatar.tsx`), so
 * that is the look members know; this module used to paint a different one
 * that only email showed. Now the server is the one renderer and the clients
 * show its PNG, so it adopts theirs — the same colour for the same name, from
 * the same function over the same string (the display name; see
 * `colourIndexFor`).
 */
export const LETTER_AVATAR_COLOURS = [
  "#ef4444", "#f97316", "#f59e0b", "#10b981", "#14b8a6", "#06b6d4",
  "#3b82f6", "#6366f1", "#8b5cf6", "#a855f7", "#ec4899", "#f43f5e",
] as const;

/**
 * The web's `getColor`, kept verbatim (doubles and all — `hash << 5` truncates
 * to int32 each round while the sum does not), so a name's colour is the one
 * the clients drew. `test/letter-avatar.test.ts` holds it to a copy of theirs.
 */
export function colourIndexFor(name: string): number {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = name.charCodeAt(i) + ((hash << 5) - hash);
  }
  return Math.abs(hash) % LETTER_AVATAR_COLOURS.length;
}

/**
 * THE GLYPH ALPHABET IS CLOSED, AND THAT IS AN ABUSE CONTROL
 *
 * THE BUG THIS FIXES (batch-1 review). `glyphFor` used to return
 * `letter.toUpperCase()` for ANY code point in the URL, so the cache key space
 * was the whole of Unicode. A loop over
 * `/api/v1/media/letter-avatars/{U+4E00..U+9FFF}/48.png` is ~21,000 distinct
 * keys against a 512-entry cache that `clear()`s wholesale on overflow: the hit
 * rate collapses to roughly zero and every one of those UNAUTHENTICATED
 * requests becomes an SVG->PNG `sharp` render. On a four-core box that is a CPU
 * amplifier with no session behind it, and the only thing capping it was the
 * global request limiter — which `src/http/rate-limit.ts` has to loosen for
 * media, or a member scrolling their own feed 429s their own avatars.
 *
 * So the input alphabet is closed instead. Every request now resolves to one of
 * `ALPHABET.size` glyphs, the cache holds ALL of them at ALL sizes and colours
 * the routes can ask for (see `CACHE_LIMIT`), and after warm-up a Unicode sweep
 * renders NOTHING: it is a `Map.get` per request, the same cost as any other
 * cache hit. The rate limit then only has to bound bandwidth, not CPU, which is
 * what makes the large media bucket in `src/http/rate-limit.ts` safe.
 *
 * THE SET IS FIXED (OSO-949): every uppercase letter and digit Neureal drew
 * when it was the face (the glyphs are Inter's now) — Latin with its accents, Ł, Þ, a few Greek capitals — which
 * `letter-avatar-glyphs.ts` lists and this reads. A letter outside it falls to
 * its NFD base letter when that is in the set (a Vietnamese `Ứ` is a `U`), and
 * to `?` otherwise: Cyrillic, CJK, an emoji.
 */
const ALPHABET: ReadonlySet<string> = new Set(Object.keys(GLYPH_PATHS));

/**
 * The sizes the colour-indexed route renders at: the three `avatarObject`
 * mints (§1.11). Anything else snaps up to one of them, so the key space is
 * glyphs x colours x three, not x the thirteen legacy sizes.
 */
export const LETTER_AVATAR_SIZES = [48, 96, 256] as const;

export function snapToLetterAvatarSize(size: number): number {
  return LETTER_AVATAR_SIZES.find((s) => s >= size) ?? LETTER_AVATAR_SIZES.at(-1)!;
}

/**
 * BIG ENOUGH TO HOLD THE ENTIRE KEY SPACE, derived rather than guessed: every
 * glyph in every colour at the three minted sizes, plus every glyph in its
 * letter-hashed colour at every legacy size (the four-segment route below).
 * The cache therefore cannot overflow, and the `clear()` below is an
 * unreachable backstop rather than the eviction policy it used to be — which is
 * what turned a full cache into a cold one on the 513th distinct key.
 */
const cache = new Map<string, Buffer>();
const CACHE_LIMIT =
  ALPHABET.size *
  (LETTER_AVATAR_COLOURS.length * LETTER_AVATAR_SIZES.length + ALLOWED_SIZES.length);

/**
 * The PNG for `letter` (any string: only its first character counts, closed by
 * `glyphFor`) on colour `colourIndex`, `size` pixels square. A colour index of
 * `null` is the legacy URL's, which carries no colour: it is the glyph's own
 * hash, so the old address still gets a stable colour in the new style.
 */
export async function letterAvatarPng(
  letter: string,
  colourIndex: number | null,
  size: number,
): Promise<Buffer> {
  const glyph = glyphFor(letter);
  const colour = LETTER_AVATAR_COLOURS[colourIndex ?? colourIndexFor(glyph)];
  if (!colour) throw new RangeError(`no letter-avatar colour ${colourIndex}`);
  const key = `${glyph}:${colour}:${size}`;

  const hit = cache.get(key);
  if (hit) return hit;

  const svg = Buffer.from(svgFor(glyph, colour, size));
  const png = await sharp(svg, { density: 96 })
    .resize(size, size, { fit: "fill" })
    .png()
    .toBuffer();

  if (cache.size >= CACHE_LIMIT) cache.clear();
  cache.set(key, png);
  return png;
}

/**
 * One character FROM THE CLOSED ALPHABET, and nothing else.
 *
 * `avatarObject` hands this the DISPLAY NAME (O-21); a legacy URL hands it its
 * letter segment. The first code point is upper-cased — as the clients'
 * `name.trim()[0]?.toUpperCase()` did — and if the font has no such capital,
 * its NFD base letter stands in (`ǖ` -> `U`); everything else, including a
 * control character, an emoji, a whole word's tail, or the 21,000 CJK code
 * points somebody will eventually sweep, becomes `?`.
 *
 * EXPORTED SO IT CAN BE TESTED DIRECTLY. The property that matters — the output
 * is always a member of `ALPHABET`, whatever the input — is what bounds the
 * cache, and asserting it through the HTTP route would only ever sample it.
 */
export function glyphFor(letter: string): string {
  const first = [...letter.trim()][0];
  if (!first) return "?";
  // `toUpperCase` on some code points yields MORE than one character (`ß` ->
  // `SS`); that is not a member of the set, and its first letter is the base.
  const upper = first.toUpperCase();
  if (ALPHABET.has(upper)) return upper;
  const base = upper.normalize("NFD")[0] ?? "";
  return ALPHABET.has(base) ? base : "?";
}

/** The closed set itself, for the test that pins the bound. */
export const LETTER_AVATAR_ALPHABET: ReadonlySet<string> = ALPHABET;

/**
 * OUTLINES, NOT `<text>` — see `letter-avatar-glyphs.ts`. A `<path>` needs no
 * font on the host, and the glyph never reaches the markup, only its
 * pre-computed geometry. A square: the clients round it, as they round a photo.
 */
function svgFor(glyph: string, colour: string, size: number): string {
  const path = GLYPH_PATHS[glyph] ?? GLYPH_PATHS["?"];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 100 100">
  <rect width="100" height="100" fill="${colour}"/>
  <path d="${path}" fill="#ffffff"/>
</svg>`;
}

/**
 * THE FACE OF A DELETED ACCOUNT (drizzle/0108): a grey person, no letter — the
 * name is gone with the account, and grey is in none of the twelve identity
 * colours, so it cannot be read as somebody's. One picture per size, so it is
 * cached for good.
 */
const deletedCache = new Map<number, Buffer>();

export async function deletedPersonAvatarPng(size: number): Promise<Buffer> {
  const hit = deletedCache.get(size);
  if (hit) return hit;
  const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 96 96">
  <rect width="96" height="96" fill="#9ca3af"/>
  <circle cx="48" cy="37" r="16" fill="#f3f4f6"/>
  <path d="M18 86c4-17 16-26 30-26s26 9 30 26z" fill="#f3f4f6"/>
</svg>`);
  const png = await sharp(svg, { density: 96 })
    .resize(size, size, { fit: "fill" })
    .png()
    .toBuffer();
  deletedCache.set(size, png);
  return png;
}
