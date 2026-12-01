import { describe, it, expect, beforeAll } from "vitest";
import { loadEmojiCatalog, type EmojiCatalog } from "../standard-emojis";
import { rankEmojiSuggestions } from "../emoji/suggestions";
import type { CustomEmoji } from "../api/emojis";

/**
 * OSO-1415: the group's own emoji are ranked in the composer's `:` list with
 * the standard ones, not listed after all of them.
 */
const custom = (id: number, shortcode: string) =>
  ({ id, shortcode, url: `https://x.test/${shortcode}.png` }) as unknown as CustomEmoji;

const names = (rows: ReturnType<typeof rankEmojiSuggestions>) =>
  rows.map((r) => (r.kind === "custom" ? `custom:${r.emoji.shortcode}` : r.emoji.shortcode));

describe("rankEmojiSuggestions", () => {
  let catalog: EmojiCatalog;
  beforeAll(async () => {
    catalog = await loadEmojiCatalog();
  });
  const rank = (q: string, emojis: CustomEmoji[], limit = 20) =>
    names(rankEmojiSuggestions(q, catalog.search(q, limit), emojis, limit));

  it("puts a group emoji whose name starts with the query among the standard prefix matches, shortest first", () => {
    const rows = rank("ale", [custom(1, "alert"), custom(2, "kale")]);
    // `alert` (5) sorts with the standard names that start with "ale", ahead of
    // `alembic` (7); `kale` only contains it, so it comes after every prefix.
    expect(rows.indexOf("custom:alert")).toBeLessThan(rows.indexOf("alembic"));
    expect(rows.indexOf("custom:kale")).toBeGreaterThan(rows.indexOf("alembic"));
    // The standard order among itself is the catalog's own.
    expect(rows.filter((r) => !r.startsWith("custom:"))).toEqual(catalog.search("ale", 20).map((e) => e.shortcode));
  });

  it("keeps a group emoji whose name starts with the query when 20 standard ones match it by keyword", () => {
    // "hjerte" is a keyword of far more than 20 standard emoji (tiers 1-2),
    // which by name alone would push the group's `hjerteblink` (tier 3) out.
    const hearts = catalog.search("hjerte", 30);
    expect(hearts.length).toBeGreaterThan(20);
    const rows = rank("hjerte", [custom(1, "hjerteblink")]);
    expect(rows).toHaveLength(20);
    expect(rows[0]).toBe("custom:hjerteblink");
  });

  it("puts an exact name first", () => {
    expect(rank("tak", [custom(1, "takket"), custom(2, "tak")])[0]).toBe("custom:tak");
  });

  it("leaves out a group emoji that does not match, and cuts the merged list at the limit", () => {
    expect(rank("ale", [custom(1, "hest")])).not.toContain("custom:hest");
    expect(rank("a", [custom(1, "zzz_a")], 5)).toHaveLength(5);
  });

  it("puts the group's own first on a bare colon, so a full catalog page does not cut them", () => {
    const rows = rank("", [custom(1, "hest"), custom(2, "ko")]);
    expect(catalog.search("", 20)).toHaveLength(20);
    expect(rows).toHaveLength(20);
    expect(rows.slice(0, 2)).toEqual(["custom:hest", "custom:ko"]);
    expect(rows.slice(2)).toEqual(catalog.search("", 18).map((e) => e.shortcode));
  });
});
