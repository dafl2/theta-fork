/**
 * The web app's emoji catalog — the full Unicode set with Danish search words
 * (OSO-742) — used as is, not copied: see metro.config.js. Only these
 * dependency-free modules may be imported from next-app.
 *
 * Imported statically and built here, not through the web's lazy
 * `loadEmojiCatalog`: Metro's dev server cannot serve a lazy chunk for a file
 * outside the app's folder. The ~200 KB is in the bundle either way on a phone.
 */
import raw from "../../../next-app/lib/data/emoji.json";
import { buildEmojiCatalog, type EmojiCatalog, type RawCatalog } from "../../../next-app/lib/standard-emojis";

export type { EmojiCatalog, StandardEmoji } from "../../../next-app/lib/standard-emojis";
export { EMOJI_CATEGORIES, type EmojiCategory } from "../../../next-app/lib/emoji/categories";

let catalog: EmojiCatalog | null = null;

/** Built on first use (a few ms for 1,914 rows), then kept. */
export function emojiCatalog(): EmojiCatalog {
  return (catalog ??= buildEmojiCatalog(raw as unknown as RawCatalog));
}
