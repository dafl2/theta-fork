import { describe, it, expect } from "vitest";
import { withSelected } from "@/lib/reactions";

describe("withSelected", () => {
  const e = (emoji: string) => ({ emoji, url: null });
  const bar = ["👍", "❤️", "😂", "😮", "😢", "😡"].map(e);

  it("puts a held emoji that is not on the bar first, keeping the bar's length", () => {
    expect(withSelected(bar, [e("🎉")]).map((x) => x.emoji)).toEqual(["🎉", "👍", "❤️", "😂", "😮", "😢"]);
  });

  it("takes only ONE such extra, the latest, so the bar keeps its quick reactions (OSO-1242)", () => {
    const held = ["😀", "😁", "😃", "😄", "😅", "😆", "🎉"].map(e);
    expect(withSelected(bar, held).map((x) => x.emoji)).toEqual(["🎉", "👍", "❤️", "😂", "😮", "😢"]);
  });
});
