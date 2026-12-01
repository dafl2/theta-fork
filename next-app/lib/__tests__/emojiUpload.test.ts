import { describe, it, expect } from "vitest";
import { slugifyEmojiName, sanitizeEmojiName, emojiFileError, MAX_EMOJI_BYTES } from "../emoji/upload";

function fileOf(name: string, type: string, size: number): File {
  const f = new File(["x"], name, { type });
  // `File` has no writable size, and constructing a 300 KB blob to test a
  // number is wasteful.
  Object.defineProperty(f, "size", { value: size });
  return f;
}

describe("slugifyEmojiName", () => {
  it("turns a filename into a usable shortcode", () => {
    expect(slugifyEmojiName("Glad Hund.png")).toBe("glad_hund");
  });

  it("collapses and trims underscores", () => {
    expect(slugifyEmojiName("__hej!!__ verden .gif")).toBe("hej_verden");
  });

  it("keeps a hyphen, which the server allows", () => {
    expect(slugifyEmojiName("glad-hund.png")).toBe("glad-hund");
  });

  it("truncates to the server's fifty characters", () => {
    expect(slugifyEmojiName(`${"a".repeat(60)}.png`)).toBe("a".repeat(50));
    // The cut must not leave a dangling separator behind.
    expect(slugifyEmojiName(`${"a".repeat(49)}_b.png`)).toBe("a".repeat(49));
  });

  it("falls back below the two-character minimum", () => {
    expect(slugifyEmojiName("a.png")).toBe("emoji");
    expect(slugifyEmojiName("ab.png")).toBe("ab");
  });

  it("falls back rather than returning an empty shortcode", () => {
    // A name that reduces to nothing used to produce "", which then failed
    // validation with a message about the wrong thing.
    expect(slugifyEmojiName("😀.png")).toBe("emoji");
  });
});

describe("sanitizeEmojiName", () => {
  it("strips what a shortcode may not hold, but keeps a hyphen", () => {
    // Both forms refused `-` while the server accepted it.
    expect(sanitizeEmojiName("Glad-Hund! 2")).toBe("glad-hund2");
  });
});

describe("emojiFileError", () => {
  it("accepts an ordinary image", () => {
    expect(emojiFileError(fileOf("a.png", "image/png", 1024), "da")).toBeNull();
  });

  it("refuses a file that is not an image", () => {
    expect(emojiFileError(fileOf("a.pdf", "application/pdf", 1024), "da")).toContain("billedfiler");
  });

  it("refuses an image over the ceiling", () => {
    // The check the picker's form did not have at all — it would upload a
    // 4 MB photo and learn better only from the server.
    expect(emojiFileError(fileOf("big.png", "image/png", MAX_EMOJI_BYTES + 1), "da")).toContain("2 MB");
  });

  it("accepts one exactly at the ceiling", () => {
    expect(emojiFileError(fileOf("edge.png", "image/png", MAX_EMOJI_BYTES), "da")).toBeNull();
  });
});
