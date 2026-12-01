import { describe, it, expect } from "vitest";
import { altTextInput, normalizeAltText, stackLabel, withAltText } from "../altText";

describe("the picture-description rules (OSO-1339)", () => {
  it("trims, and calls blank none", () => {
    expect(normalizeAltText("  En kat  ")).toBe("En kat");
    expect(normalizeAltText("   ")).toBeNull();
    expect(normalizeAltText(undefined)).toBeNull();
  });

  it("names a picture with its description, or as before", () => {
    expect(withAltText("Vis billede 1", " En kat ")).toBe("Vis billede 1: En kat");
    expect(withAltText("Vis billede 1", "")).toBe("Vis billede 1");
  });

  it("names a stack with the front picture's words only, cut at a word past 150", () => {
    const items = [
      { kind: "image", altText: "En kat" },
      { kind: "image", altText: "En hund" },
    ];
    expect(stackLabel("Vis 2 billeder", items)).toBe("Vis 2 billeder: En kat");
    expect(stackLabel("Vis 2 billeder", [{ kind: "video" }, ...items])).toBe("Vis 2 billeder");
    const long = `${"ord ".repeat(60)}slut`;
    const name = stackLabel("Vis 1 billede", [{ kind: "image", altText: long }]);
    expect(name.endsWith("ord…")).toBe(true);
    expect(name.length).toBeLessThanOrEqual("Vis 1 billede: ".length + 151);
  });

  it("sends only a description that was touched, so an untouched one is kept", () => {
    expect(altTextInput({ describable: true, altText: "Gemt" })).toEqual({});
    expect(altTextInput({ describable: true, altText: " Ny ", edited: true })).toEqual({ altText: "Ny" });
    expect(altTextInput({ describable: true, altText: "", edited: true })).toEqual({ altText: null });
    expect(altTextInput({ describable: false, altText: "x", edited: true })).toEqual({});
  });
});

describe("describable", () => {
  it("is a picture or a video, never a file or a sound clip", async () => {
    const { describable } = await import("../altText");
    expect(["image", "video", "file", "audio"].map(describable)).toEqual([true, true, false, false]);
  });
});
