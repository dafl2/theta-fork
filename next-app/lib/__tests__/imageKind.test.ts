// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { storedAsImage } from "../imageKind";
import { kindForFile } from "../postRaw";

describe("which files are pictures (OSO-1339)", () => {
  it("follows the server's extension list, not the browser's type", () => {
    expect(storedAsImage("kat.JPG", "image/jpeg")).toBe(true);
    expect(storedAsImage("tegning.svg", "image/svg+xml")).toBe(true);
    expect(storedAsImage("scan.tiff", "image/tiff")).toBe(false);
    expect(storedAsImage("billede", "image/png")).toBe(true);
  });

  it("puts a TIFF in the tray as a file, so it gets no description field", () => {
    expect(kindForFile(new File(["x"], "scan.tiff", { type: "image/tiff" }))).toBe("file");
    expect(kindForFile(new File(["x"], "kat.heic", { type: "image/heic" }))).toBe("image");
  });
});
