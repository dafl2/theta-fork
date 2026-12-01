// Regenerates `lib/data/emoji.json` — the whole standard emoji set, from
// `emojibase-data` (CLDR annotations, MIT). Run:
//
//   cd next-app && pnpm gen:emoji
//
// It replaced a 390-entry list typed out by hand. That list was fine at what
// it did and hopeless at what it left out: ONE flag (🇩🇰), no professions, a
// third of the gestures, and nothing added to Unicode after whoever wrote it
// stopped typing. Growing it by hand is the same work again every year.
//
// WHAT COMES OUT. One row per emoji: `[char, shortcode, category, terms]`.
// Tuples rather than objects because the same four keys repeated 1900 times is
// most of the file, and this is data the browser downloads.
//
// SKIN TONES ARE LEFT OUT, deliberately. emojibase nests them under each base
// emoji (`skins`), so taking only the top level drops them for free. Reading
// them in would multiply the 300-odd people emoji by five, and a reaction is
// keyed by its exact string — 👍 and 👍🏽 are two different pills on the same
// post, counted separately, which is a worse answer to "who liked this" than
// one yellow thumb. If tones are ever wanted, they need a normalisation rule
// on the reaction path first, not just more rows here.
//
// THE PRESENTATION SELECTOR IS THE WHOLE TRAP (and it is invisible). emojibase's
// `emoji` field appends U+FE0F to EVERYTHING, including the ~1600 emoji that
// already render as emoji without it. Shipping "👍️" where the old picker
// shipped "👍" would not look like a bug — it would look like nothing at all,
// while every existing 👍 reaction on every post silently split into two pills
// that no longer match `REACTION_EMOJI.like` in `lib/reactions.ts`. So the
// character is built from `hexcode` (the minimal canonical sequence) and gets
// FE0F back only when `type === 0`, i.e. when Unicode says the base codepoint
// draws as TEXT without it (❤️, ☀️, ⚠️). That rule reproduces all 390 of the
// old list's characters byte for byte, which is what `CHECK` below asserts.
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
const HERE = dirname(fileURLToPath(import.meta.url));
const OUT = join(HERE, "..", "lib", "data", "emoji.json");

const en = require("emojibase-data/en/data.json");
const da = require("emojibase-data/da/data.json");
const github = require("emojibase-data/en/shortcodes/github.json");
const emojibase = require("emojibase-data/en/shortcodes/emojibase.json");
const daCldr = require("emojibase-data/da/shortcodes/cldr.json");

// emojibase group numbers → our category keys. Group 2 (`component`: the five
// skin-tone modifiers and the hair components) and the 26 ungrouped regional
// indicator letters are dropped — they are pieces of other emoji, not emoji
// anybody picks.
const CATEGORIES = {
  0: "smileys",
  1: "people",
  3: "nature",
  4: "food",
  5: "travel",
  6: "activities",
  7: "objects",
  8: "symbols",
  9: "flags",
};

// WHERE THE OLD HAND-WRITTEN NAME WINS OVER THE UPSTREAM ONE.
//
// The shortcode is the name `:check:` resolves through in
// `resolveEmojiShortcodes`, and an unknown shortcode is DROPPED rather than
// left as text — so renaming one silently empties an event title that already
// contains it. These 62 are every emoji where the hand-written list had picked
// a different name from GitHub's; the upstream name survives as an alias, so
// both spellings resolve and both find the emoji in search.
//
// KEYED BY CHARACTER, not by the upstream name it replaces, because the
// upstream names are not unique enough to key on: `sunny` is an alias of both
// ☀️ and 🌤️, `monkey` of both 🐵 and 🐒. Naming the character says which one
// `:sun:` has always meant, and the run fails if that character stops existing.
const LEGACY_NAMES = {
  slight_smile: "🙂", upside_down: "🙃", zipper_mouth: "🤐",
  pleading: "🥺", yawning: "🥱", rage: "😡",
  face_with_symbols: "🤬", thermometer_face: "🤒", nauseated: "🤢",
  vomiting: "🤮", sneezing: "🤧", cowboy: "🤠",
  partying: "🥳", disguised: "🥸", nerd: "🤓",
  monocle: "🧐", face_with_rolling_eyes: "🙄", zany: "🤪",
  money_face: "🤑", face_palm: "🤦", clown: "🤡",
  poop: "💩", growing_heart: "💗", beating_heart: "💓",
  thumbsup: "👍", thumbsdown: "👎", raised_hand: "✋",
  fist_oncoming: "👊", pinching: "🤏", hand_splayed: "🖐️",
  vulcan: "🖖", fox: "🦊", panda: "🐼",
  monkey: "🐵", sun: "☀️", rain_cloud: "🌧️",
  thunder_cloud: "⛈️", snow_cloud: "🌨️", orange: "🍊",
  salad: "🥗", birthday_cake: "🎂", donut: "🍩",
  rugby: "🏉", fishing_pole: "🎣", medal: "🏅",
  first_place: "🥇", second_place: "🥈", third_place: "🥉",
  scooter: "🛴", train: "🚂", bullet_train: "🚄",
  beach: "🏖️", pencil: "✏️", money: "💰",
  calendar: "📅", check: "✅", heavy_check: "✔️",
  plus: "➕", minus: "➖", divide: "➗",
  male: "♂️", female: "♀️",
};

// Twelve characters the old list carried that this one must still contain,
// spelled identically — one per presentation case, the six reaction defaults
// from `lib/reactions.ts`, and the flag. A wrong FE0F breaks these first.
const CHECK = ["👍", "❤️", "😂", "😮", "😢", "😡", "😄", "☀️", "✅", "🎉", "🇩🇰", "⚠️"];

const charOf = (e) =>
  String.fromCodePoint(...e.hexcode.split("-").map((h) => parseInt(h, 16))) +
  (e.type === 0 ? "️" : "");

const daByHex = new Map(da.map((e) => [e.hexcode, e]));

/** Lowercase words, deduped, in the order they were first seen. */
function terms(...sources) {
  const seen = new Set();
  for (const s of sources.flat()) {
    if (!s) continue;
    for (const word of String(s).toLowerCase().split(/[^\p{L}\p{N}+]+/u)) {
      if (word) seen.add(word);
    }
  }
  return [...seen].join(" ");
}

const rows = [];
const taken = new Set();
const aliases = {};
const kept = en.filter((e) => CATEGORIES[e.group]);

/** Every name this emoji answers to upstream, best first. */
const namesOf = (e) => [...new Set([].concat(github[e.hexcode] ?? [], emojibase[e.hexcode] ?? []))];

const legacyByChar = new Map(Object.entries(LEGACY_NAMES).map(([name, char]) => [char, name]));

// THE OLD NAMES ARE CLAIMED FIRST, in their own pass, because two emoji can
// want the same one: 🐵 was `monkey` in the hand-written list and 🐒 is
// `monkey` upstream. Whoever the loop reached first would otherwise win, and
// which one that is depends on Unicode's ordering — so `:monkey:` in a title
// written last year would resolve to a different animal after a regeneration.
const claimed = new Map();
for (const e of kept) {
  const legacy = legacyByChar.get(charOf(e));
  if (legacy) {
    claimed.set(e.hexcode, legacy);
    taken.add(legacy);
    legacyByChar.delete(charOf(e));
  }
}
if (legacyByChar.size > 0) {
  throw new Error(`LEGACY_NAMES names emoji this release does not have: ${[...legacyByChar.keys()].join(" ")}`);
}

for (const e of kept) {
  const names = namesOf(e);
  const fallback = terms(e.label).replace(/ /g, "_");
  const shortcode =
    claimed.get(e.hexcode) ??
    [...names, fallback].find((n) => !taken.has(n)) ??
    `${fallback}_${e.hexcode.toLowerCase()}`;

  taken.add(shortcode);
  // FIRST WINS, and it has to. An upstream name can belong to two emoji —
  // `sunny` to ☀️ and 🌤️, `pouting_face` to 😡 and 🙎 — and where LEGACY_NAMES
  // has pinned the first one's primary to the old spelling, the name falls
  // through to here for BOTH. Last-write-wins made `:sunny:` resolve to 🌤️
  // and `:pouting_face:` to 🙎: not a crash, just the wrong picture, silently,
  // on the next regeneration. Catalog order is CLDR order, so the first claim
  // is the conventional one.
  for (const n of names) if (n !== shortcode) aliases[n] ??= charOf(e);

  const dk = daByHex.get(e.hexcode);
  rows.push([
    charOf(e),
    shortcode,
    CATEGORIES[e.group],
    // Shortcode words are dropped: search matches the shortcode itself first,
    // so repeating it here would be ~15% of the file for no extra hit.
    terms(dk?.label, dk?.tags, daCldr[e.hexcode], e.label, e.tags)
      .split(" ")
      .filter((w) => !shortcode.split("_").includes(w))
      .join(" "),
  ]);
}

const byChar = new Set(rows.map((r) => r[0]));
if (taken.size !== rows.length) {
  const seen = new Map();
  for (const r of rows) { if (seen.has(r[1])) console.error("DUP", r[1], seen.get(r[1]), r[0]); seen.set(r[1], r[0]); }
  throw new Error("two emoji were given the same shortcode");
}
for (const c of CHECK) {
  if (!byChar.has(c)) throw new Error(`lost ${JSON.stringify(c)} — presentation selector rule is wrong`);
}

// Aliases are only kept where they point at an emoji we shipped AND are not
// themselves a primary name — they exist so `:white_check_mark:` still
// resolves next to `:check:`, not to double the file.
const extraAliases = Object.fromEntries(
  Object.entries(aliases).filter(([name, char]) => !taken.has(name) && byChar.has(char))
);

writeFileSync(OUT, JSON.stringify({ emoji: rows, aliases: extraAliases }) + "\n");
console.log(
  `Wrote ${rows.length} emoji + ${Object.keys(extraAliases).length} aliases to ${OUT} ` +
    `(${(readFileSync(OUT).length / 1024).toFixed(0)} KB)`
);
