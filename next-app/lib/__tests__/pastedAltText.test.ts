// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { meaningfulAlt, pastedAltTexts } from "../pastedAltText";

const png = (name: string) => new File(["x"], name, { type: "image/png" });

describe("pastedAltTexts (OSO-1339)", () => {
  it("gives a picture copied from a page that page's alt", () => {
    const file = png("a.png");
    const altFor = pastedAltTexts('<meta charset="utf-8"><img src="https://x/a.png" alt="  En  kat\n i et vindue ">', [file]);
    expect(altFor?.(file)).toBe("En kat i et vindue");
  });

  it("pairs several by order when the counts agree", () => {
    const [a, b] = [png("a.png"), png("b.png")];
    const altFor = pastedAltTexts('<img alt="Første"><img alt=""><img alt="Anden">', [a, b]);
    expect(altFor).toBeUndefined();
    const paired = pastedAltTexts('<img alt="Første"><img alt="Anden">', [a, b]);
    expect(paired?.(a)).toBe("Første");
    expect(paired?.(b)).toBe("Anden");
  });

  it("has nothing for an empty alt, no img, or no picture", () => {
    const file = png("a.png");
    expect(pastedAltTexts('<img src="x" alt="">', [file])).toBeUndefined();
    expect(pastedAltTexts("<p>tekst</p>", [file])).toBeUndefined();
    expect(pastedAltTexts('<img alt="Dok">', [new File(["x"], "a.pdf", { type: "application/pdf" })])).toBeUndefined();
  });

  it("is capped at the server's 1000 characters", () => {
    const file = png("a.png");
    expect(pastedAltTexts(`<img alt="${"x".repeat(1200)}">`, [file])?.(file)).toHaveLength(1000);
  });
});

describe("meaningfulAlt (OSO-1339)", () => {
  it("passes words that say what the picture shows", () => {
    expect(meaningfulAlt("En kat i et vindue")).toBe(true);
    expect(meaningfulAlt("Logo for Roskilde Festival")).toBe(true);
  });

  it("refuses filenames, numbers and placeholder words", () => {
    for (const junk of ["", "  ", "IMG_2034.jpg", "IMG_2034", "DSC-0042", "foto.PNG", "2024_05_01", "123", "image", "Billede", "LOGO", "ikon", "photo"]) {
      expect(meaningfulAlt(junk), junk).toBe(false);
    }
  });

  it("leaves a pasted picture with a junk alt undescribed", () => {
    const file = png("a.png");
    expect(pastedAltTexts('<img alt="IMG_2034.jpg">', [file])).toBeUndefined();
    expect(pastedAltTexts('<img alt="image">', [file])).toBeUndefined();
  });
});
