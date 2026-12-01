import type { CustomEmoji } from "@/lib/api/emojis";
import { matchRank, type StandardEmoji } from "@/lib/standard-emojis";

export type EmojiSuggestion =
  | { kind: "standard"; emoji: StandardEmoji }
  | { kind: "custom"; emoji: CustomEmoji };

/**
 * THE COMPOSER'S `:` LIST IS ONE LIST (OSO-1415). The group's own emoji used
 * to follow every standard one under a header of their own, so `:ale` showed
 * seven standard emoji before the group's `:alert:`. They are ranked here by
 * the catalog's own tiers (`matchRank`): an exact name first, then the names
 * that start with what was typed, shortest first. A group emoji whose name
 * starts with what was typed ranks with the best of those (tier 1), ahead of
 * standard ones that only carry it as a keyword.
 *
 * `standard` is the catalog's search result, already in tier order; sorting
 * is stable, so its order among itself is kept. A bare `:` matches nothing in
 * particular: the group's own emoji come first there, then the standard ones.
 * The catalog alone fills the limit on a bare `:`, so with everything ranked
 * equal the cut would drop every one of the group's.
 */
export function rankEmojiSuggestions(
  query: string,
  standard: StandardEmoji[],
  custom: CustomEmoji[],
  limit: number,
): EmojiSuggestion[] {
  const q = query.toLowerCase().trim();
  const rows: { s: EmojiSuggestion; rank: [number, number] }[] = [];
  for (const emoji of standard) {
    rows.push({ s: { kind: "standard", emoji }, rank: (q && matchRank(emoji.shortcode, ` ${emoji.terms} `, q)) || [0, 0] });
  }
  for (const emoji of custom) {
    const code = emoji.shortcode.toLowerCase();
    // A group emoji has no keywords, so by name alone a prefix match is tier
    // 3, and a word that is a keyword of 20 standard emoji (tiers 1-2, as
    // `:hjerte`) would push the group's `:hjerteblink:` off the list. Its
    // name starting with the query is the best match it can make: tier 1.
    const rank = !q ? [-1, 0] : code !== q && code.startsWith(q) ? [1, code.length] : matchRank(code, "", q);
    if (rank) rows.push({ s: { kind: "custom", emoji }, rank: rank as [number, number] });
  }
  return rows
    .sort((a, b) => a.rank[0] - b.rank[0] || a.rank[1] - b.rank[1])
    .slice(0, limit)
    .map((row) => row.s);
}
