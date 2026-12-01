import { describe, it, expect } from "vitest";
import m from "@/lib/i18n/messages/about";

/** /om's English day tally and headings; the Danish side is `tallySentence` itself. */
describe("/om's changelog chrome in English", () => {
  it("tallies a day the way the Danish does, leaving out empty categories", () => {
    expect(m.en.tally({ tilfoejet: 3, aendret: 0, fikset: 4 })).toBe("3 added and 4 fixed");
    expect(m.en.tally({ tilfoejet: 1, aendret: 2, fikset: 5 })).toBe("1 added, 2 changed and 5 fixed");
    expect(m.en.tally({ tilfoejet: 0, aendret: 1, fikset: 0 })).toBe("1 changed");
    expect(m.en.tally({ tilfoejet: 0, aendret: 0, fikset: 0 })).toBe("");
    expect(m.da.tally({ tilfoejet: 3, aendret: 0, fikset: 4 })).toBe("3 ting tilføjet og 4 ting fikset");
  });

  it("dates a day in English, day before month", () => {
    expect(m.en.dayHeading(8, "September", 2026)).toBe("8 September 2026");
    expect(m.da.dayHeading(8, "september", 2026)).toBe("8. september 2026");
    expect(m.en.category("fikset")).toBe("Fixed");
  });

  it("counts the folded days on the expand toggle, singular for one", () => {
    expect(m.en.showOlder(12)).toBe("Show older changes (12 days)");
    expect(m.en.showOlder(1)).toBe("Show older changes (1 day)");
    expect(m.da.showOlder(12)).toBe("Vis ældre ændringer (12 dage)");
    expect(m.da.showOlder(1)).toBe("Vis ældre ændringer (1 dag)");
  });
});
