import { describe, it, expect } from "vitest";
import { showPostTitle } from "../postTitle";

/**
 * The card and the lightbox each had their own copy of this, and they did not
 * agree: the lightbox still ran a UUID guard the card had deliberately dropped
 * when v1 landed. These pin the one rule that is left.
 */
describe("showPostTitle", () => {
  it("shows a title that says something the body does not", () => {
    expect(showPostTitle({ title: "Sommerfest", excerpt: "Vi mødes på fredag." })).toBe(true);
  });

  it("hides a title the body merely repeats", () => {
    expect(showPostTitle({ title: "Sommerfest", excerpt: "Sommerfest" })).toBe(false);
  });

  it("hides a title the excerpt opens with", () => {
    // An excerpt is the body's opening, so a title it starts with is a
    // duplicate of the first line rather than a heading for it.
    expect(showPostTitle({ title: "Sommerfest", excerpt: "Sommerfest hos Ida på fredag" })).toBe(false);
  });

  it("ignores the ellipsis a truncated title carries", () => {
    // The excerpt is cut, the title it was cut from is not — comparing them
    // with the ellipsis still attached never matches.
    expect(showPostTitle({ title: "Sommerfest…", excerpt: "Sommerfest hos Ida" })).toBe(false);
  });

  it("hides an empty or absent title", () => {
    expect(showPostTitle({ title: "", excerpt: "noget" })).toBe(false);
    expect(showPostTitle({ title: null, excerpt: "noget" })).toBe(false);
    expect(showPostTitle({ excerpt: "noget" })).toBe(false);
  });

  it("no longer hides a title that merely looks like a UUID", () => {
    // THE DIVERGENCE THIS REPLACED. The lightbox suppressed anything matching
    // a UUID; the card stopped, because v1 does not put generated titles on the
    // wire (C3) — `title` is `string | null` and means it. A member who
    // genuinely titles a post with an id gets to keep it, on both surfaces.
    expect(
      showPostTitle({
        title: "3f2504e0-4f89-41d3-9a0c-0305e82c3301",
        excerpt: "Om den sag vi talte om",
      }),
    ).toBe(true);
  });
});
