/** With `softHyphenate`: break real words where the language allows, anything else anywhere. */
export const HYPHENATE_CLASS = "hyphens-auto [overflow-wrap:anywhere]";

/** U+00AD: invisible, but where a line breaks on it the browser draws "-". */
const SHY = "­";

/**
 * A WORD TOO LONG FOR ITS LINE BREAKS WITH A HYPHEN. `hyphens: auto` finds the
 * breaks in real words, but a made-up one ("somethingdfsdfsdf") has none, and
 * `overflow-wrap: anywhere` breaks it without the "-". So every long word gets
 * a soft hyphen every few letters; on screen nothing changes until it wraps.
 */
export function softHyphenate(text: string, longWord = 12, every = 6): string {
  return text.replace(new RegExp(`\\S{${longWord},}`, "gu"), (word) => {
    const letters = [...word];
    let out = "";
    letters.forEach((letter, i) => {
      // Not right after the start nor right before the end: "-x" alone on a line reads as a typo.
      if (i > 0 && i % every === 0 && letters.length - i >= 3) out += SHY;
      out += letter;
    });
    return out;
  });
}
