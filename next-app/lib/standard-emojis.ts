// SHARED WITH THE NATIVE APP: mobile/ imports this file as it is (see
// mobile/metro.config.js), so it must stay dependency-free — no React, no
// Next, nothing from node_modules, no "@/" imports.
import type { EmojiCategory } from "./emoji/categories";

export type { EmojiCategory };

export interface StandardEmoji {
  shortcode: string;
  char: string;
  category: EmojiCategory;
  /** Lowercase Danish and English search words, space-separated. */
  terms: string;
}

export interface EmojiCatalog {
  /** Every standard emoji, in Unicode order — which is also a sane browse order. */
  all: StandardEmoji[];
  byCategory: ReadonlyMap<EmojiCategory, StandardEmoji[]>;
  /** Ranked matches for a search box or a `:` autocomplete. */
  search(query: string, limit?: number): StandardEmoji[];
  /**
   * `:tada:` → 🎉, for text that will be rendered as PLAIN text.
   *
   * It lives here rather than in `lib/hooks/useTitle.ts`, where it was written:
   * nothing about it is a hook, and the server needs it too. `generateMetadata`
   * for `/begivenheder/[id]` runs on the server and feeds both the tab title and
   * the unfurled link-preview card, and an event called "Sommerfest :tada:" was
   * showing the literal shortcode in both.
   *
   * AN UNKNOWN SHORTCODE IS DROPPED, not left as `:foo:`. A group's CUSTOM
   * emoji is not in this catalog — those are rendered as an image by the cooked
   * pipeline, which a title cannot do, so the choice is between dropping the
   * token and printing markup at the user.
   *
   * EXCEPT ONE WITH NO LETTER IN IT (OSO-729), which is a clock, not a code:
   * "Møde 10:30:45" lost its `:30:` and read "Møde 1045". Known all-digit
   * names (`:100:`, `:+1:`) still resolve; an unknown one is left as typed.
   */
  resolveShortcodes(text: string): string;
}

/**
 * THE CATALOG IS DOWNLOADED, NOT BUNDLED — 1,914 emoji with Danish and English
 * search words are ~66 KB gzipped, and three quarters of the app's pages have
 * no use for a single byte of it.
 *
 * So it is one `import()`, memoised for the life of the tab, and every caller
 * asks for it only when it can actually be needed: the picker when it opens,
 * the composer when a `:` is typed, `useTitle` only when the title it was
 * handed contains a colon at all. Reach for `useEmojiCatalog` in a component
 * rather than calling this directly; the promise is for the server, where the
 * import is a plain require and costs the reader nothing.
 */
let pending: Promise<EmojiCatalog> | undefined;

export function loadEmojiCatalog(): Promise<EmojiCatalog> {
  // Cast because TypeScript widens a JSON import to `string[][]` (and types
  // all 937 alias keys individually, which is its own kind of slow) — the
  // shape is guaranteed by the generator, not by the import.
  pending ??= import("./data/emoji.json")
    .then((m) => build(m.default as unknown as RawCatalog))
    // A FAILURE MUST NOT BE MEMOISED. The classic one is a tab left open
    // across a deploy, whose hashed chunk is gone: caching that rejection
    // leaves every picker in the tab on "Henter emojis…" for good, and on the
    // server it would downgrade every event page's metadata for the life of
    // the process. Forgetting it means the next caller — reopening the picker,
    // the next request — simply tries again.
    .catch((err) => {
      pending = undefined;
      throw err;
    });
  return pending;
}

export interface RawCatalog {
  emoji: [char: string, shortcode: string, category: string, terms: string][];
  /** The upstream spellings a shortcode ALSO answers to (`white_check_mark` → ✅). */
  aliases: Record<string, string>;
}

/**
 * Exported for the native app, which imports `data/emoji.json` statically and
 * builds the same catalog synchronously: Metro's dev server cannot serve the
 * lazy chunk `loadEmojiCatalog` asks for when the file sits outside the app's
 * own folder. The web keeps the lazy `import()`.
 */
export function buildEmojiCatalog(raw: RawCatalog): EmojiCatalog {
  return build(raw);
}

function build(raw: RawCatalog): EmojiCatalog {
  const all: StandardEmoji[] = raw.emoji.map(([char, shortcode, category, terms]) => ({
    char,
    shortcode,
    category: category as EmojiCategory,
    terms,
  }));

  const byCategory = new Map<EmojiCategory, StandardEmoji[]>();
  for (const emoji of all) {
    const bucket = byCategory.get(emoji.category);
    if (bucket) bucket.push(emoji);
    else byCategory.set(emoji.category, [emoji]);
  }

  // Padded once rather than per keystroke: the whole-word tier below asks
  // `" " + term + " "` of all 1,914 rows on every character typed.
  const haystack = all.map((e) => ` ${e.terms} `);

  const byShortcode = new Map<string, string>(Object.entries(raw.aliases));
  for (const e of all) byShortcode.set(e.shortcode, e.char);

  return {
    all,
    byCategory,
    search: (query, limit = 30) => search(all, haystack, query, limit),
    resolveShortcodes: (text) =>
      text.replace(
        /:([a-z0-9_+-]+):/g,
        (token, code) => byShortcode.get(code) ?? (/[a-z]/.test(code) ? "" : token)
      ),
  };
}

/**
 * SIX TIERS, and the order is the whole feature. Searching "hjerte" in a set
 * this size matches several hundred rows, so what decides whether the box
 * feels broken is which six of them land in the first line.
 *
 * A WHOLE KEYWORD OUTRANKS A SHORTCODE THAT MERELY STARTS WITH THE QUERY, and
 * that is the one ordering here that is not obvious. The shortcodes are
 * English and the people typing are not: "mad" is food in Danish and the start
 * of `madagascar`, "sol" is the sun and the start of `solomon_islands`.
 * Ranking the exact keyword first is what puts 😋 and ☀️ above two flags
 * nobody was looking for. An exact shortcode still wins outright, so the
 * composer's `:tada:` autocomplete is unaffected.
 *
 * A ONE- OR TWO-LETTER QUERY IS A PREFIX BEING TYPED, NOT A WORD SOMEBODY
 * MEANS, so it does not get that tier at all. CLDR files every flag's country
 * code as a keyword of its own — `SM`, `TH`, `GR` — and treating those as
 * words somebody meant put San Marino above every smiley for `:sm`.
 */
function search(
  all: StandardEmoji[],
  haystack: string[],
  query: string,
  limit: number
): StandardEmoji[] {
  const q = query.toLowerCase().trim();
  if (!q) return all.slice(0, limit);

  const tiers: { emoji: StandardEmoji; rank: number }[][] = [[], [], [], [], [], []];
  for (let i = 0; i < all.length; i++) {
    const hit = matchRank(all[i]!.shortcode, haystack[i]!, q);
    if (hit) tiers[hit[0]]!.push({ emoji: all[i]!, rank: hit[1] });
  }

  // Ties keep catalog order, which is CLDR's: 👍 before 🇹🇭 for "th", because
  // people come before flags and both names are eight characters long.
  return tiers
    .flatMap((tier) => tier.sort((a, b) => a.rank - b.rank))
    .slice(0, limit)
    .map((hit) => hit.emoji);
}

/**
 * Which of `search`'s six tiers a row falls in for `q` (lowercased, trimmed),
 * and its rank inside that tier; null when it does not match. `terms` is the
 * row's search words with a space at each end.
 *
 * Exported for the composer's `:` autocomplete (OSO-1415), which ranks a
 * group's custom emoji in ONE list with these: a custom emoji has no search
 * words, so it is passed `""` and can only land in a shortcode tier (0, 3 or
 * 5), beside the standard emoji whose names match the same way.
 */
export function matchRank(shortcode: string, terms: string, q: string): [tier: number, rank: number] | null {
  const wholeWord = q.length > 2;
  // WHAT THE MATCH WAS ON DECIDES HOW THE TIER IS ORDERED, which is the
  // correction to an earlier version that ranked every tier by where the
  // query fell in `terms`. For a tier that matched the SHORTCODE that number
  // is meaningless — the query need not be in `terms` at all — and
  // `indexOf`'s -1 sorted those ahead of everything, so ❤️ came eighteenth
  // for "he" behind three emoji containing no "he" anywhere.
  //
  //   matched the shortcode → the shorter name is the closer match
  //                           ("heart" before "heavy_equals_sign")
  //   matched a keyword     → the earlier word is the more central one
  //                           (`terms` is written name-first, so "hjerte" is
  //                           the second word of ❤️ and the ninth of 💌)
  //
  // A keyword's rank is where that WORD starts, not `indexOf(q)` (OSO-753):
  // the bare substring found "smil" inside "smilende" at 1, and put every
  // smiling face ahead of the ones that carry "smil" as a word. And among
  // the whole-word hits, the one whose shortcode also starts with the query
  // goes first — it is the emoji that OWNS the word (😄 `smile` for "smil"),
  // where the rest merely list it among a dozen keywords.
  if (shortcode === q) return [0, 0];
  if (wholeWord && terms.includes(` ${q} `)) {
    return shortcode.startsWith(q) ? [1, shortcode.length] : [2, terms.indexOf(` ${q} `)];
  }
  if (shortcode.startsWith(q)) return [3, shortcode.length];
  if (terms.includes(` ${q}`)) return [4, terms.indexOf(` ${q}`)];
  if (shortcode.includes(q)) return [5, shortcode.length];
  return null;
}
