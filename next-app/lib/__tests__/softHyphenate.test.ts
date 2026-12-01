import { describe, it, expect } from "vitest";
import { softHyphenate } from "../softHyphenate";

describe("softHyphenate", () => {
  it("leaves short words alone", () => {
    expect(softHyphenate("Nose work for begyndere")).toBe("Nose work for begyndere");
  });

  it("puts soft hyphens into a long word, and nothing else", () => {
    const out = softHyphenate("somethinge somethingdfsdfsdfdsfsdf");
    expect(out.replace(/­/g, "")).toBe("somethinge somethingdfsdfsdfdsfsdf");
    expect(out.split(" ")[1]).toContain("­");
    expect(out.split(" ")[0]).not.toContain("­");
  });
});
