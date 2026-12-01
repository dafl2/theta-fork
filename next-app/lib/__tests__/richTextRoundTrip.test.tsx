import { describe, expect, it } from "vitest";
import { editorRoundTrip } from "@/lib/richText/roundTrip";

/** OSO-1493: a stored text and an edited one are compared as the editor writes them back. */
describe("editorRoundTrip", () => {
  it("writes a text the way the editor does after drawing it", () => {
    expect(editorRoundTrip("* a\n+ b")).toBe("- a\n- b");
    expect(editorRoundTrip("## H\nTekst")).toBe("## H\n\nTekst");
  });

  it("is its own fixed point, so a drawn text compares equal to its source", () => {
    for (const md of ["* a\n+ b", "## H\nTekst", "Hej **med** dig @[12] :tada:", "Linje 1\nLinje 2"]) {
      expect(editorRoundTrip(editorRoundTrip(md))).toBe(editorRoundTrip(md));
    }
  });

  it("keeps a change of formatting, and drops the space around", () => {
    expect(editorRoundTrip("**Hej**")).not.toBe(editorRoundTrip("Hej"));
    expect(editorRoundTrip("  Hej \n")).toBe("Hej");
    expect(editorRoundTrip("")).toBe("");
  });
});
