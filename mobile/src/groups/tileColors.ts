/**
 * THE PICTURE A GROUP GETS WHEN IT HAS NONE — the web's `lib/tileColors.ts`,
 * kept identical so a group wears the same colours in the app as on the site:
 * its initials on one of these Os & Data brand pairs, chosen by its id. Add
 * new pairs at the END only — reordering gives existing groups new colours.
 */
const PAIRS: readonly { background: string; letter: string }[] = [
  { background: "#6E31FF", letter: "#E2D6FF" },
  { background: "#9CED7C", letter: "#363442" },
  { background: "#2B7E65", letter: "#E8F7F3" },
  { background: "#363442", letter: "#D5D3DC" },
  { background: "#B3E5D6", letter: "#363442" },
  { background: "#A783FF", letter: "#3C04C8" },
  { background: "#807B95", letter: "#FFFFFF" },
  { background: "#54DE10", letter: "#363442" },
  { background: "#3C04C8", letter: "#E2D6FF" },
  { background: "#66CBAD", letter: "#363442" },
  { background: "#CEF5BF", letter: "#363442" },
  { background: "#D5D3DC", letter: "#6E31FF" },
];

export function defaultTileColors(id: number): { background: string; letter: string } {
  const index = ((Math.trunc(id) % PAIRS.length) + PAIRS.length) % PAIRS.length;
  return PAIRS[index]!;
}

/** "Sønderlundskvarteret Grønne …" → "SG", "Albumklubben" → "Al" — the web's `initialsOf`. */
export function initialsOf(name: string, count: 1 | 2 = 2): string {
  const lead = (word: string[]) => word.find((c) => /[\p{L}\p{N}]/u.test(c)) ?? word[0] ?? "";
  const words = name.trim().split(/\s+/).filter(Boolean).map((w) => Array.from(w));
  const first = words[0] ?? [];
  if (count === 1 || first.length === 0) return lead(first).toUpperCase();
  if (words[1]) return (lead(first) + lead(words[1])).toUpperCase();
  const start = first.indexOf(lead(first));
  return lead(first).toUpperCase() + (first[start + 1] ?? "");
}
