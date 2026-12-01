import { describe, expect, it } from "vitest";
import { emojiFileError } from "../emoji/upload";
import { buildEventIcs, icsFilename } from "../ics";

/** The English side of the `lib/` helpers that take a locale. */
describe("lib helpers in English", () => {
  it("refuses a non-image emoji in English", () => {
    const pdf = new File(["x"], "a.pdf", { type: "application/pdf" });
    expect(emojiFileError(pdf, "en")).toBe("Only image files are allowed (PNG, JPG, GIF, WebP).");
  });

  it("writes the calendar file's link line and fallback name in English", () => {
    const ics = buildEventIcs(
      { id: 8, title: "Dinner", startsAt: "2026-09-12T15:00:00Z", url: "https://theta.dk/begivenheder/8" },
      "en",
    );
    expect(ics).toContain("See the event: https://theta.dk/begivenheder/8");
    expect(icsFilename("🎉", "en")).toBe("event.ics");
  });
});

describe("formatFileSize", () => {
  it("writes the decimal the reader's way", async () => {
    const { formatFileSize } = await import("../documents");
    expect(formatFileSize(1.5 * 1024 * 1024, "da")).toBe("1,5 MB");
    expect(formatFileSize(1.5 * 1024 * 1024, "en")).toBe("1.5 MB");
    expect(formatFileSize(2048, "da")).toBe("2 KB");
    expect(formatFileSize(0, "en")).toBe("");
  });
});
