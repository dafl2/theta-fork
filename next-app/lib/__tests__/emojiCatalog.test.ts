import { describe, it, expect, beforeAll } from "vitest";
import { loadEmojiCatalog, type EmojiCatalog } from "../standard-emojis";
import { EMOJI_CATEGORY_KEYS } from "../emoji/categories";
import { REACTION_EMOJI } from "../reactions";

/**
 * THE GENERATED CATALOG — `lib/data/emoji.json`, written by
 * `scripts/generate-emoji-catalog.mjs` from emojibase.
 *
 * These tests exist because the file is regenerated rather than edited: a new
 * emojibase release can change a name, a category or — the one that does real
 * damage — the exact character string, and nothing in a diff of 1,914 machine-
 * written rows would make that visible to a reader.
 */
describe("emoji catalog", () => {
  let catalog: EmojiCatalog;
  beforeAll(async () => {
    catalog = await loadEmojiCatalog();
  });

  it("covers the whole standard set, in every category", () => {
    expect(catalog.all.length).toBeGreaterThan(1800);
    for (const key of EMOJI_CATEGORY_KEYS) {
      expect(catalog.byCategory.get(key)?.length ?? 0).toBeGreaterThan(50);
    }
    expect(new Set(catalog.all.map((e) => e.shortcode)).size).toBe(catalog.all.length);
  });

  /**
   * THE PRESENTATION SELECTOR, which is the only way this file can break
   * something that is already on the site.
   *
   * A reaction is stored and addressed by its exact emoji string, so 👍 and
   * 👍️ (the same emoji with a redundant U+FE0F) are two different pills on the
   * same post. emojibase's own `emoji` field appends FE0F to everything, and
   * the generator undoes that for the ~1600 emoji that do not need it. If that
   * rule ever stops matching what the rest of the app believes, it shows up
   * here first and not as a user asking why there are two thumbs-up.
   */
  it("spells every default reaction the way lib/reactions.ts does", () => {
    const chars = new Set(catalog.all.map((e) => e.char));
    for (const [name, char] of Object.entries(REACTION_EMOJI)) {
      expect(chars.has(char), `${name} (${JSON.stringify(char)}) is not in the catalog`).toBe(true);
    }
  });

  it("keeps ❤️ and ☀️ with their variation selector, and 👍 without one", () => {
    const charOf = (shortcode: string) => catalog.all.find((e) => e.shortcode === shortcode)?.char;
    expect(charOf("heart")).toBe("❤️");
    expect(charOf("sun")).toBe("☀️");
    expect(charOf("thumbsup")).toBe("👍");
  });

  describe("resolveShortcodes", () => {
    it("resolves a shortcode an event title may already contain", () => {
      expect(catalog.resolveShortcodes("Sommerfest :tada:")).toBe("Sommerfest 🎉");
    });

    /**
     * The 62 names the hand-written list had picked for itself. They are the
     * ones already sitting in group and event names, so the generator pins
     * them (`LEGACY_NAMES`) rather than taking emojibase's spelling — while
     * emojibase's spelling still resolves alongside.
     */
    it("keeps the old names working, and answers to the upstream one too", () => {
      expect(catalog.resolveShortcodes(":check:")).toBe("✅");
      expect(catalog.resolveShortcodes(":white_check_mark:")).toBe("✅");
      expect(catalog.resolveShortcodes(":monkey:")).toBe("🐵");
      expect(catalog.resolveShortcodes(":sun:")).toBe("☀️");
    });

    /**
     * An upstream name can belong to two emoji — `sunny` to both ☀️ and 🌤️ —
     * and the generator lets the first claim stand. Getting this backwards
     * does not fail anything: it just quietly resolves to the wrong picture.
     */
    it("gives a contested alias to the conventional emoji", () => {
      expect(catalog.resolveShortcodes(":sunny:")).toBe("☀️");
    });

    it("drops an unknown shortcode rather than printing it", () => {
      expect(catalog.resolveShortcodes("Gruppen :brosten:")).toBe("Gruppen ");
    });

    /** OSO-729: a time or a range is not a shortcode, and was being eaten. */
    it("leaves an unknown all-digit token as typed, while :100: and :+1: still resolve", () => {
      expect(catalog.resolveShortcodes("Møde 10:30:45")).toBe("Møde 10:30:45");
      expect(catalog.resolveShortcodes(":100: :+1:")).toBe("💯 👍");
    });
  });

  describe("search", () => {
    it("finds an emoji by its DANISH name", () => {
      const hits = (q: string) => catalog.search(q, 10).map((e) => e.char);
      expect(hits("hjerte")).toContain("❤️");
      expect(hits("blomst")).toContain("🌸");
      expect(hits("hund")).toContain("🐶");
      expect(hits("danmark")).toContain("🇩🇰");
    });

    /**
     * The shortcodes are English and the people typing are not. Both of these
     * used to come back a flag first — `madagascar` and `solomon_islands` both
     * start with a Danish word for something else entirely.
     */
    it("puts the Danish keyword ahead of an English shortcode that starts the same way", () => {
      expect(catalog.search("mad", 3)[0]?.category).toBe("food");
      expect(catalog.search("sol", 3)[0]?.char).toBe("☀️");
    });

    it("finds it by the English name too", () => {
      expect(catalog.search("heart", 10).map((e) => e.char)).toContain("❤️");
    });

    /**
     * Which six land in the first row is the whole of whether the box feels
     * broken: "smil" matches several hundred rows once Danish keywords are in.
     */
    it("ranks an exact shortcode above a prefix above a keyword", () => {
      expect(catalog.search("tada", 5)[0]?.char).toBe("🎉");
      expect(catalog.search("thumbsup", 5)[0]?.char).toBe("👍");
    });

    /**
     * OSO-753: the keyword tier was ranked by `terms.indexOf(q)`, a SUBSTRING
     * index — "smil" sits at 1 in every "smilende …", so 😊 😇 ☺️ 😎 came first
     * and 😄 `smile` seventh, and `:smil` + Tab inserted the wrong face.
     */
    it("ranks 😄 smile first for smil, ahead of the faces whose name starts smilende", () => {
      const smil = catalog.search("smil", 10).map((e) => e.char);
      expect(smil[0]).toBe("😄");
      for (const smilende of ["😊", "😇", "☺️", "😎"]) {
        expect(smil.indexOf(smilende)).toBeGreaterThan(0);
      }
    });

    it("matches a keyword at a word boundary, not mid-word", () => {
      const kat = catalog.search("kat", 60);
      expect(kat.map((e) => e.char)).toContain("🐱");
      expect(kat.every((e) => e.shortcode.includes("kat") || /(^| )kat/.test(e.terms))).toBe(true);
    });

    /**
     * A TWO-LETTER QUERY IS SOMEBODY MID-WORD IN THE COMPOSER, and both of
     * these have been wrong: CLDR files each flag's country code as a keyword,
     * which put San Marino above every smiley for "sm"; and ranking a
     * shortcode match by where the query fell in the KEYWORDS — which for a
     * shortcode match is -1, sorting first — put ❤️ eighteenth for "he",
     * behind emoji containing no "he" at all.
     */
    it("answers a two-letter prefix with the shortest matching name", () => {
      expect(catalog.search("sm", 1)[0]?.shortcode).toBe("smile");
      expect(catalog.search("he", 3).map((e) => e.char)).toContain("❤️");
      expect(catalog.search("th", 5).map((e) => e.char)).toContain("👍");
    });

    it("returns the head of the list for an empty query", () => {
      expect(catalog.search("", 8)).toHaveLength(8);
    });
  });
});
