import { describe, it, expect } from "vitest";
import { parsePostId } from "../postHref";

/**
 * The three spellings in the first block are the ones that made this function
 * exist: `Number` and `parseInt` each accept them and each returns a DIFFERENT
 * number, so while the page used one and `SinglePostClient` the other, the
 * server seeded post 700's document under post 7's cache key. Rejecting them
 * outright is the half of the fix that does not depend on both sides staying
 * in step — there is no id here at all, so there is nothing to disagree about.
 */
describe("parsePostId", () => {
  it("rejects every spelling Number and parseInt read differently", () => {
    // Number -> 700, parseInt -> 7. The pair that produced the bug.
    expect(parsePostId("7e2")).toBeNull();
    // Number -> 16, parseInt -> 0.
    expect(parsePostId("0x10")).toBeNull();
    // Number -> NaN, parseInt -> 12.
    expect(parsePostId("12abc")).toBeNull();
  });

  it("rejects what is not an address on this route", () => {
    expect(parsePostId("")).toBeNull();
    expect(parsePostId("0")).toBeNull();
    expect(parsePostId("-3")).toBeNull();
    expect(parsePostId("3.5")).toBeNull();
    // A leading zero is a second spelling of one post, and D8's argument
    // against two spellings of a group is the same argument.
    expect(parsePostId("007")).toBeNull();
    expect(parsePostId(" 7")).toBeNull();
    // Past 2^53 the number is no longer the id that was written down.
    expect(parsePostId("9007199254740993")).toBeNull();
  });

  it("accepts the canonical spelling", () => {
    expect(parsePostId("7")).toBe(7);
    expect(parsePostId("56808")).toBe(56808);
  });
});
