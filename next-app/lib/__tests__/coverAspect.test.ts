import { describe, it, expect } from "vitest";
import {
  COVER_ASPECT,
  COVER_ASPECT_CLASS,
  PROFILE_COVER_ASPECT,
  PROFILE_COVER_ASPECT_CLASS,
} from "../coverAspect";

/**
 * The number and the class say the same thing twice, because Tailwind cannot
 * read a class name that was computed. This is the seam where OSO-626 happened,
 * so it is the seam that gets the test: a cover cropped to one ratio and framed
 * at another looks fine and is wrong.
 *
 * NOTHING IN THIS FILE MAY SPELL A CLASS NAME IT DOES NOT MEAN — not in a
 * string, and not in this comment. Tailwind scans test files too and cannot
 * tell an error message from markup: an earlier draft wrote the arbitrary
 * aspect utility with the letters w and h where the numbers go, as a way of
 * saying "any ratio", and Tailwind duly emitted that as a real rule with
 * `aspect-ratio` set to those two letters — invalid CSS, in the production
 * bundle, from a sentence nobody would ever read. Describe such a class in
 * words, as this paragraph now does.
 */
describe.each([
  { name: "group", aspect: COVER_ASPECT, cls: COVER_ASPECT_CLASS },
  { name: "profile", aspect: PROFILE_COVER_ASPECT, cls: PROFILE_COVER_ASPECT_CLASS },
])("the $name cover's number and class agree", ({ aspect, cls }) => {
  it("parses the class back to the number", () => {
    const m = /^aspect-\[(\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?)\]$/.exec(cls);
    expect(m, `${cls} is not a width-over-height aspect class`).not.toBeNull();
    expect(Number(m![1]) / Number(m![2])).toBe(aspect);
  });

  /**
   * A literal, so Tailwind's scanner can see it. If this ever becomes a
   * template string the class silently produces no CSS and the frame collapses.
   */
  it("is a literal class name, not something built at runtime", () => {
    expect(cls).toMatch(/^aspect-\[[\d./]+\]$/);
  });
});
