import type { Block } from "../../lib/body-blocks.ts";
import { mediaUrlV1, mediaUrlV1Variant, renditionForVariant, type Rendition } from "./sign-url.ts";
import { EMOJI_VARIANT } from "./variants.ts";
import { parseMediaUrl } from "./url.ts";

/**
 * A STORED `/theta/media/…` STRING, MOVED ONTO THE v1 BUILDER
 *
 * Every OTHER media URL on the `/api/v1` wire is built from an upload id the
 * serializer holds, so moving it is a matter of calling `mediaUrlV1` instead of
 * `mediaUrl`. THREE OF THEM ARE NOT. `reactions.custom_emoji_url`,
 * `message_reactions.custom_emoji_url` and
 * `user_emoji_frequencies.custom_emoji_url` are COLUMNS: the URL was minted by
 * `mediaUrl()` at reaction time and written down, and the row that carries it
 * has no `upload_id` beside it. Repointing the writer would not help — the
 * rows already written, including every migrated one, would keep the old
 * prefix, and Step 4 has deleted `GET /theta/media/:id`. The STRING is still
 * minted (`data/reactions.ts#customEmojiMap`) as a canonical internal encoding
 * of "upload N at variant V"; it is never served, because this file rebuilds
 * every one of them before it reaches a wire. See the header of
 * `src/modules/media/url.ts`.
 *
 * So the string is parsed back to the ROW IT NAMES and rebuilt. `parseMediaUrl`
 * has existed since the media scheme shipped with no callers at all (its own
 * doc comment claims "the compatibility layer uses it"); this is that caller.
 *
 * IT IS A RELOCATION, NOT A REWRITE, AND THE DIFFERENCE IS THE TIER
 * The legacy prefix is unsigned and tier-blind; the v1 one is not. So the id
 * comes out of the string FIRST (`legacyMediaIds`), goes into the page's ONE
 * `publicTierSet` call along with every other upload the page names, and only
 * then is the URL rebuilt. A custom emoji belongs to a group, so a private
 * group's emoji is protected tier and gets `?exp=&sig=`; the tier is never
 * derived from the group the caller happens to be looking at.
 *
 * A STRING THIS CANNOT READ IS RETURNED UNTOUCHED — EXCEPT A STORAGE PATH
 * The same columns also hold pre-migration values: absolute CDN URLs,
 * `/images/emoji/...` for a standard emoji that was recorded as custom. None of
 * those names an upload row, so there is nothing to sign and nothing to
 * relocate, and blanking them would delete an image that still resolves. They
 * pass through exactly as `modules/discovery/serialize.ts` already passes
 * through the legacy `feedbacks.image_urls` fallback.
 *
 * A STORAGE PATH IS THE ONE EXCEPTION, and it is the shape the ETL and every
 * pre-batch DM reaction actually wrote:
 * `/uploads/default/original/1X/<sha1>.png` on stage,
 * `//theta-seaweedfs-filer:8333/theta/original/1X/<sha1>.png` in production
 * (quirk M2). Passing that through puts CUTOVER BLOCKER F-1's exact forbidden
 * shape on the `/api/v1` wire — a URL that encodes WHERE THE BYTES LIVE, with
 * no tier, no signature and no row to authorize against. `GET /uploads/*` is
 * one of the two addresses that SURVIVED Step 4, so this is not a countdown —
 * it is worse in one way and better in another: the address keeps working, and
 * publishing it on the v1 wire would put an unsigned, tier-blind, layout-
 * disclosing URL there forever rather than for one release.
 * (`src/routes/compat-uploads.ts` states why it survived and what has to be
 * measured before it can go.) `null` is what all five of these fields already
 * publish when there is no custom image (`ReactionSummary.counts[].url`, `Reactor.url`,
 * `MessageReaction.url`, `EmojiUse.url` are `z.string().nullable()`), so it is
 * a shape every client already handles.
 *
 * THE REPAIR IS `drizzle/0034` (OSO-479): it reads the sha1 out of the path,
 * looks it up in `uploads` and rewrites the column to `/theta/media/<id>` —
 * the form this file CAN relocate — across all three tables.
 *
 * THIS ARM SURVIVES IT, and not as a leftover. A row whose sha1 matches no
 * `uploads` row is deliberately LEFT as it is by the migration — the stored
 * string is the only surviving record of what that reaction pointed at — and
 * so is a path with no readable sha1 in it. Such a reaction renders with no
 * image instead of with an address that must not exist; the emoji itself, its
 * count and the reactor list are unaffected.
 */

export interface LegacyMediaRef {
  id: number;
  rendition: Rendition;
}

/**
 * WHERE EVERY CUSTOM EMOJI IS SERVED: the 144 px `emoji` variant, animation
 * kept (`modules/media/variants.ts#EMOJI_VARIANT` says why it is its own name).
 *
 * The listing serializers build from an upload id and name the variant
 * themselves. The STORED strings (the three `custom_emoji_url` columns and the
 * `theta-emoji` image in a body) say `/theta/media/<id>`, which parses as
 * `full`; `emojiUrl` below serves that at `emoji`, so a reaction written years
 * ago gets the small image too, with nothing rewritten in the database. A
 * stored string that already names a wire rendition keeps it.
 */
function emojiUrl(stored: string, isPublic: (id: number) => boolean): string | null {
  const ref = legacyMediaRef(stored);
  if (ref == null) return null;
  return ref.rendition === "full"
    ? mediaUrlV1Variant(ref.id, EMOJI_VARIANT, isPublic(ref.id))
    : mediaUrlV1(ref.id, ref.rendition, isPublic(ref.id));
}

/**
 * The upload row and wire rendition a stored `/theta/media/…` string names, or
 * `null` for anything that is not one.
 *
 * A variant with no wire name — the `s48` avatar family — answers `null` too:
 * `Rendition` is the closed vocabulary `mediaUrlV1` signs for, and a caller
 * that cannot name the rendition cannot mint a credential for it. No stored
 * column holds one of those today (`avatar_template` is computed, never
 * written down), so this arm is a guard rather than a case.
 */
export function legacyMediaRef(
  stored: string | null | undefined,
): LegacyMediaRef | null {
  if (stored == null || stored === "") return null;
  const parsed = parseMediaUrl(stored);
  if (!parsed) return null;
  const rendition = renditionForVariant(parsed.variant);
  if (rendition == null) return null;
  return { id: parsed.id, rendition };
}

/**
 * Every upload id named by a batch of stored strings, for the page's single
 * `publicTierSet` call. Non-media strings contribute nothing.
 */
export function legacyMediaIds(
  values: Iterable<string | null | undefined>,
): number[] {
  const ids: number[] = [];
  for (const value of values) {
    const ref = legacyMediaRef(value);
    if (ref) ids.push(ref.id);
  }
  return ids;
}

/**
 * A stored string that addresses BYTES IN THE OBJECT STORE rather than a row.
 *
 * The layout is `…/original/<n>X/<sha1>.<ext>` and `…/optimized/<n>X/…`
 * (`modules/uploads/store.ts#originalKey`), and it is matched on that segment
 * rather than on a `/uploads/` prefix so that BOTH deployments are caught:
 * stage writes the prefixed form and production writes an absolute
 * SeaweedFS URL, which is the half `keyForUrl()` already returns `null` for
 * (quirk M2 — every migrated image would have 404'd at cutover on it).
 */
function isStoragePath(stored: string): boolean {
  return /(^|\/)(original|optimized)\/\d+X\//.test(stored);
}

/**
 * The v1 URL for a stored string. `null` in, `null` out; a string that names no
 * upload row comes back unchanged, EXCEPT a storage path, which comes back
 * `null` — see the header.
 *
 * `publicIds` is the page's `publicTierSet` result. An id missing from it is
 * PROTECTED and gets signed — the fail-safe direction `modules/media/tier.ts`
 * documents, and the reason this takes the set rather than a map.
 */
export function relocateEmojiUrl(
  stored: string | null | undefined,
  publicIds: ReadonlySet<number>,
): string | null {
  if (stored == null) return null;
  const url = emojiUrl(stored, (id) => publicIds.has(id));
  if (url) return url;
  return isStoragePath(stored) ? null : stored;
}

/**
 * THE FOURTH STORED MEDIA URL: A CUSTOM EMOJI INSIDE `posts.body_html`
 *
 * `src/lib/markdown.ts` expands `:shortcode:` at WRITE time and writes
 * `<img … class="theta-emoji" src="/theta/media/<upload id>">` into the stored
 * body. That is the same canonical internal encoding the three
 * `custom_emoji_url` COLUMNS hold, for the same reason — the rendering is
 * fixed at the moment the author wrote it — and it needs the same treatment on
 * the way out, because `GET /theta/media/:id` is deleted. Without this the
 * emoji renders as a broken image, which is the second half of OSO-431.
 *
 * WHY IT MATCHES `class="theta-emoji"` AND NOT JUST A `/theta/media` `src`
 * A POST BODY IS ATTACKER-CONTROLLED TEXT and this function MINTS A
 * CREDENTIAL, so what it is willing to sign has to be something the author
 * cannot write. Markdown's own image syntax can: `![x](/theta/media/9)` cooks
 * to `<img src="/theta/media/9" alt="x">`, and signing that would hand any
 * member a valid signature for ANY upload id they care to name — a DM
 * attachment, a secret group's file. It cannot set a `class`: the parser runs
 * with `html: false` so raw tags are escaped, and the sanitizer's allowlist is
 * applied to the parser's output, not to the author's text. `class="theta-emoji"`
 * therefore has exactly ONE producer — the emoji rule, whose `src` came from
 * `customEmojiMap`, which applies `groupVisible`.
 *
 * IT ALWAYS SIGNS, AND THAT IS THE POINT OF DOING IT WITHOUT A TIER SET
 * `relocateEmojiUrl` above takes the page's `publicTierSet` because a public
 * upload should get an unsigned, `immutable` URL. This one does not, and the
 * difference is deliberate rather than a shortcut: a signature is checked
 * BEFORE the public-tier arm in `routes/v1/media.ts`, so a signed URL is
 * correct for both tiers, and taking the set here would put an extra query on
 * every serializer that renders a body — including the ones that hold no set
 * at all (a removed post in the moderation queue). The cost is that a PUBLIC
 * group's emoji is cached for one signing window instead of forever; the
 * expiry is hour-rounded, so every viewer in the window still shares one
 * byte-identical URL.
 *
 * The `&` between `exp` and `sig` is left RAW rather than escaped to `&amp;`.
 * It has to be: `src/http/state.ts` finds media URLs in the SERIALIZED
 * DOCUMENT with `MEDIA_URL_PATTERN` to redact the credential before hashing
 * and to learn the payload's deadline, and an escaped separator is invisible
 * to it — which would make a body carrying an emoji re-hash once per window
 * for every client at once. `&sig` and `&exp` are not character references
 * (named ones without a trailing `;` are a closed legacy list), so the HTML
 * parser leaves both alone.
 */
const EMOJI_IMG = /<img\b[^>]*>/gi;

export function relocateEmojiHtml(html: string): string;
export function relocateEmojiHtml(html: null): null;
export function relocateEmojiHtml(html: string | null): string | null;
export function relocateEmojiHtml(html: string | null): string | null {
  if (html == null || !html.includes("theta-emoji")) return html;
  return html.replace(EMOJI_IMG, (tag) => {
    if (!/\bclass="theta-emoji"/.test(tag)) return tag;
    const src = /\bsrc="([^"]*)"/.exec(tag);
    if (!src) return tag;
    const url = emojiUrl(src[1]!, () => false);
    if (!url) return tag;
    return tag.replace(src[0], `src="${url}"`);
  });
}

/**
 * `relocateEmojiHtml` for a body's BLOCKS (OSO-777): the same stored
 * `/theta/media/<id>` on an `emoji` node, rebuilt the same way. The same
 * argument makes signing safe here: an `emoji` node has exactly one producer,
 * the emoji rule (src/lib/body-blocks.ts reads it off the rule's
 * `theta-emoji` token), so an author cannot name an upload into one. A block
 * `image` is the author's own markdown and is never signed.
 */
export function relocateEmojiBlocks(blocks: Block[] | null): Block[] | null {
  return blocks == null ? null : (relocateNode(blocks) as Block[]);
}

/**
 * Rebuilt only along a path that holds an emoji: an unchanged subtree comes
 * back as the SAME object, so a body without emoji allocates nothing. Every
 * node has at most one child list (`content`, `blocks` or `items`).
 */
function relocateNode(node: unknown): unknown {
  if (Array.isArray(node)) {
    let out: unknown[] | null = null;
    node.forEach((child, i) => {
      const moved = relocateNode(child);
      if (moved !== child) (out ??= node.slice())[i] = moved;
    });
    return out ?? node;
  }
  const n = node as { type?: string; url?: string } & Record<string, unknown>;
  if (n.type === "emoji") {
    const url = n.url ? emojiUrl(n.url, () => false) : null;
    return url ? { ...n, url } : node;
  }
  for (const key of ["content", "blocks", "items"]) {
    if (n[key] === undefined) continue;
    const moved = relocateNode(n[key]);
    if (moved !== n[key]) return { ...n, [key]: moved };
  }
  return node;
}
