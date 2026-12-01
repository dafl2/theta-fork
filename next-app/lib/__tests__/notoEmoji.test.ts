import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import raw from "../data/emoji.json";
import { notoEmojiKey, notoEmojiPath } from "../emoji/noto";

/** OSO-1293: the reaction faces are files in public/, named by codepoint. */
describe("notoEmojiPath", () => {
  it("names a face by its codepoints, without the presentation selector", () => {
    expect(notoEmojiKey("👍")).toBe("1f44d");
    // ❤ and ❤️ are both stored as reactions; one picture.
    expect(notoEmojiKey("❤️")).toBe("2764");
    expect(notoEmojiKey("❤")).toBe("2764");
    expect(notoEmojiKey("🇩🇰")).toBe("1f1e9-1f1f0");
    expect(notoEmojiKey("#️⃣")).toBe("23-20e3");
    expect(notoEmojiKey("🧑‍🧑‍🧒")).toBe("1f9d1-200d-1f9d1-200d-1f9d2");
  });

  it("has no picture for a group's own emoji, held by its shortcode", () => {
    expect(notoEmojiPath("brosten")).toBeNull();
    expect(notoEmojiPath("")).toBeNull();
    expect(notoEmojiPath("👍")).toBe("/emoji/noto/1f44d.webp");
  });

  it("has a file for every emoji either picker offers, and asks for no other", () => {
    const chars = (raw as { emoji: string[][] }).emoji.map(([char]) => char!);
    // The one sequence the Noto build does not join is never requested: the
    // system draws it.
    expect(chars.filter((char) => notoEmojiPath(char) === null)).toEqual(["⛓️‍💥"]);
    const missing = chars
      .map(notoEmojiPath)
      .filter((path): path is string => path !== null && !existsSync(join(__dirname, "..", "..", "public", path)));
    expect(missing).toEqual([]);
  });
});
