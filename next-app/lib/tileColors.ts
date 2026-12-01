/**
 * THE PICTURE A GROUP OR EVENT GETS WHEN IT HAS NONE: its first letter on one
 * of these colour pairs, from the Os & Data brand book.
 *
 * A LIST OF THEM HAS TO BE TOLD APART AT A GLANCE (recognition over recall,
 * Nielsen's 6th heuristic). One colour for every missing picture made a list of
 * such groups a column of identical squares, which only the name could tell
 * apart — and in the folded side menu there is no name. So each group has a
 * pair of its own.
 *
 * DERIVED FROM THE ID, NOT STORED: the same group gets the same pair on every
 * page, every device and every visit, with nothing to keep in the database or
 * to fill in for existing groups, and groups created one after another — whose
 * ids differ by one — never share a pair. A group's pair can only change if
 * this list is reordered, so add new pairs at the END.
 *
 * The letter is meant to be made out, not to shout: roughly 3:1 to 9:1 against
 * its ground, and it is decorative (`aria-hidden`) — the group's name beside it,
 * or its tooltip, is what a screen reader reads. None of the grounds is the pale
 * violet of a highlighted row, so a picture never vanishes into the row it is on.
 */
const PAIRS: readonly { background: string; letter: string }[] = [
  { background: "#6E31FF", letter: "#E2D6FF" }, // Deep Violet / Deep Violet Bright
  { background: "#9CED7C", letter: "#363442" }, // Wicked Matrix Light / Dark Matter
  { background: "#2B7E65", letter: "#E8F7F3" }, // Havgrøn Dark / Havgrøn Bright
  { background: "#363442", letter: "#D5D3DC" }, // Dark Matter / Dark Matter Bright
  { background: "#B3E5D6", letter: "#363442" }, // Havgrøn Light / Dark Matter
  { background: "#A783FF", letter: "#3C04C8" }, // Deep Violet Light / Deep Violet Dark
  { background: "#807B95", letter: "#FFFFFF" }, // Dark Matter Light / white
  { background: "#54DE10", letter: "#363442" }, // Wicked Matrix / Dark Matter
  { background: "#3C04C8", letter: "#E2D6FF" }, // Deep Violet Dark / Deep Violet Bright
  { background: "#66CBAD", letter: "#363442" }, // Havgrøn / Dark Matter
  { background: "#CEF5BF", letter: "#363442" }, // Wicked Matrix Bright / Dark Matter
  { background: "#D5D3DC", letter: "#6E31FF" }, // Dark Matter Bright / Deep Violet
];

export function defaultTileColors(id: number): { background: string; letter: string } {
  const index = ((Math.trunc(id) % PAIRS.length) + PAIRS.length) % PAIRS.length;
  return PAIRS[index]!;
}

/**
 * A name's initials for its picture: the first letters of its first two words
 * ("Sønderlundskvarteret Grønne …" → "SG"), or the first two letters of a
 * one-word name ("Albumklubben" → "Al"). Two letters rather than one make two
 * groups with the same colour pair much less likely to look the same — the
 * colour and the letters each tell them apart (redundant coding). By code
 * POINT, so an emoji-led name keeps its emoji whole.
 */
export function initialsOf(name: string, count: 1 | 2 = 2): string {
  // A word's initial is its first letter or digit — "(Claude)" gives "C", not
  // "(" — and only a word with neither (an emoji) gives its first character.
  const lead = (word: string[]) => word.find((c) => /[\p{L}\p{N}]/u.test(c)) ?? word[0] ?? "";
  const words = name.trim().split(/\s+/).filter(Boolean).map((w) => Array.from(w));
  const first = words[0] ?? [];
  if (count === 1 || first.length === 0) return lead(first).toUpperCase();
  if (words[1]) return (lead(first) + lead(words[1])).toUpperCase();
  const start = first.indexOf(lead(first));
  return lead(first).toUpperCase() + (first[start + 1] ?? "");
}
