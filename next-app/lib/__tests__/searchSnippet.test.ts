import { describe, expect, it } from "vitest";
import { snippetRuns } from "../searchSnippet";

describe("snippetRuns", () => {
  it("marks the ranges and keeps every character of the text", () => {
    expect(snippetRuns({ text: "plant tomater nu", highlights: [{ start: 6, end: 13 }] })).toEqual([
      { text: "plant ", hit: false },
      { text: "tomater", hit: true },
      { text: " nu", hit: false },
    ]);
  });

  it("clips a range it cannot trust instead of losing text", () => {
    const runs = snippetRuns({
      text: "abcdef",
      highlights: [{ start: 4, end: 99 }, { start: 0, end: 2 }, { start: 1, end: 3 }, { start: 5, end: 5 }],
    });
    expect(runs.map((r) => r.text).join("")).toBe("abcdef");
    expect(runs.filter((r) => r.hit).map((r) => r.text)).toEqual(["ab", "c", "ef"]);
  });
});
