// SHARED WITH THE NATIVE APP: mobile/ imports this file as it is (see
// mobile/metro.config.js), so it must stay dependency-free — no React, no
// Next, nothing from node_modules, no "@/" imports.
/**
 * A REACTION IS DRAWN WITH NOTO COLOR EMOJI, everywhere (OSO-1293): the
 * reaction picker and the pills, on the web and in the app, so the face
 * somebody picked is the face everybody sees. Emoji typed into text keep the
 * system's look (Niels, 2026-11-02).
 *
 * The pictures are ours, served from our own origin (`public/emoji/noto/`,
 * made by `scripts/generate-noto-emoji.mjs`): a third-party CDN would hand
 * every reader's address to somebody else on every feed.
 */

/**
 * The file name for an emoji: its codepoints in hex, joined by "-", WITHOUT
 * U+FE0F. The presentation selector picks emoji over text and Noto has only
 * the one, so ❤ and ❤️ (both in the wild as reactions) are the same picture.
 */
export function notoEmojiKey(emoji: string): string {
  const points: string[] = [];
  for (const ch of emoji) {
    const cp = ch.codePointAt(0)!;
    if (cp !== 0xfe0f) points.push(cp.toString(16));
  }
  return points.join("-");
}

/**
 * Catalog emoji with no picture, because the Noto build does not draw them
 * (the generator prints these): ⛓️‍💥, which it does not join. Never asked for.
 */
const NO_FILE = new Set(["26d3-200d-1f4a5"]);

/**
 * Where the picture is, from the site's root, or null for what is not a
 * character (a group's custom emoji, held by its shortcode) and for `NO_FILE`.
 * An emoji outside the catalog has no file either: the caller falls back to
 * the glyph on a 404.
 */
export function notoEmojiPath(emoji: string): string | null {
  if (!emoji || /^[a-z0-9_+-]+$/i.test(emoji)) return null;
  const key = notoEmojiKey(emoji);
  return NO_FILE.has(key) ? null : `/emoji/noto/${key}.webp`;
}
