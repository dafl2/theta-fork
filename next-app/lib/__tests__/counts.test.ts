import { describe, it, expect } from "vitest";
import {
  attendeeCountLabel,
  interestedCountLabel,
  memberCountLabel,
  memberWord,
  subGroupWord,
} from "../counts";

/**
 * ONE MEMBER IS A "MEDLEM".
 *
 * `lib/counts.ts` was created in this batch to hold exactly this rule, and
 * three screens still printed the plural by hand next to an import from it:
 * the OG card and `GroupHeader` said "1 medlemmer", `EventCard` and the event
 * page said "1 interesserede", and the statistik headline said "1
 * undergrupper". Every other call site in the batch went through here and got
 * it right — which is the whole failure: one server-known quantity, spelled
 * two ways depending on which screen was showing it.
 */
describe("the Danish count labels", () => {
  it("is singular at one and plural everywhere else", () => {
    expect(memberWord(1, "da")).toBe("medlem");
    expect(memberWord(0, "da")).toBe("medlemmer");
    expect(memberWord(2, "da")).toBe("medlemmer");
    expect(subGroupWord(1, "da")).toBe("undergruppe");
    expect(subGroupWord(3, "da")).toBe("undergrupper");
  });

  it("labels one attendee and one interested person correctly", () => {
    expect(attendeeCountLabel(1, "da")).toBe("1 deltager");
    expect(attendeeCountLabel(2, "da")).toBe("2 deltagere");
    expect(interestedCountLabel(1, "da")).toBe("1 interesseret");
    expect(interestedCountLabel(4, "da")).toBe("4 interesserede");
  });

  it("keeps the da-DK thousands separator on every one of them", () => {
    expect(memberCountLabel(1234, "da")).toBe("1.234 medlemmer");
    expect(attendeeCountLabel(1234, "da")).toBe("1.234 deltagere");
    expect(interestedCountLabel(1234, "da")).toBe("1.234 interesserede");
  });
});

describe("the English count labels", () => {
  it("pluralises and separates thousands the British way", () => {
    expect(memberCountLabel(1, "en")).toBe("1 member");
    expect(memberCountLabel(1234, "en")).toBe("1,234 members");
    expect(attendeeCountLabel(2, "en")).toBe("2 attendees");
    expect(interestedCountLabel(1, "en")).toBe("1 interested");
    expect(subGroupWord(1, "en")).toBe("subgroup");
  });
});

/**
 * GREENLANDIC PUTS THE NUMERAL AFTER THE NOUN (docs/i18n/glossary-kl.md,
 * "Grammar traps"), and the order lives in `messages/format.ts`, not here.
 */
describe("the Greenlandic count labels", () => {
  it("puts the noun first and the count in Danish shape", () => {
    expect(memberCountLabel(1, "kl")).toBe("ilaasortaq 1");
    expect(memberCountLabel(1234, "kl")).toBe("ilaasortat 1.234");
    expect(attendeeCountLabel(3, "kl")).toBe("peqataasut 3");
  });
});
