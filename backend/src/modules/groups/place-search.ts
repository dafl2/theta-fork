import PLACE_NAMES from "./place-names.json" with { type: "json" };

/**
 * `baseLocation` TOKENS WHOSE PLACE A SEARCH TERM NAMES.
 *
 * A group stores its place as a token (`kommune:0851`), never its name, so
 * "Aalborg" cannot be found by `ILIKE` on the row. This turns the term into the
 * tokens it names, the way the place picker (`searchLocations` in
 * `next-app/lib/locations.ts`) does: digits are a postnummer prefix, anything
 * else the start of a word in the name. "Aalborg" is `kommune:0851` and
 * `postnummer:9000`, `9200 Aalborg SV`, …; it is NOT `region:1081` — a region
 * names its groups only when they are placed on the region itself.
 *
 * A COPY, not an import: the backend image is `backend/` alone and cannot read
 * `next-app/` at runtime. `place-names.json` is the token → name half of
 * `next-app/lib/data/locations.json`, written by the same generator, and
 * `test/place-search.test.ts` fails when the two disagree.
 */
const ENTRIES = Object.entries(PLACE_NAMES as Record<string, string>).map(
  ([token, name]) => ({
    token,
    words: " " + name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " "),
    code: token.split(":")[1]!,
  }),
);

export function placeTokensMatching(term: string): string[] {
  const q = term.trim().toLowerCase();
  if (q === "") return [];
  if (/^\d+$/.test(q)) {
    return ENTRIES.filter((e) => e.token.startsWith("postnummer:") && e.code.startsWith(q)).map(
      (e) => e.token,
    );
  }
  // THE LABELS A PLACE IS SHOWN WITH (`locationLabel`, next-app/lib/
  // locations.ts) find it too: "9000 Aalborg" is a postnummer by its number
  // and name, "Aalborg Kommune" a kommune by its name — the place names here
  // carry neither part.
  const postnummer = q.match(/^(\d+)\s+(.+)$/);
  if (postnummer) return named(postnummer[2]!, "postnummer:", postnummer[1]!);
  const kommune = q.match(/^(.+?)\s+kommune$/);
  if (kommune) return named(kommune[1]!, "kommune:");
  return named(q);
}

/**
 * A WORD of the name starts with the term — the header search's rule for
 * names — so "a" is the places that begin with A, not every place with an A
 * in it. Separators are spaces either side, so "sv" finds "9200 Aalborg SV"
 * and "nord" finds "Region Nordjylland". `kind` and `code`: only places of
 * that kind, whose code starts so.
 */
function named(term: string, kind?: string, code?: string): string[] {
  const words = term.replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  // Only separators ("." or "-"): no word to start a place's word with.
  if (words === "") return [];
  return ENTRIES.filter(
    (e) =>
      (!kind || e.token.startsWith(kind)) &&
      (!code || e.code.startsWith(code)) &&
      e.words.includes(" " + words),
  ).map((e) => e.token);
}
