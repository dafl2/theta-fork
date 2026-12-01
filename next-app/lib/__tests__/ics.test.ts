import { describe, it, expect } from "vitest";
import { buildEventIcs, icsFilename } from "../ics";

/**
 * THE ESCAPING IS THE REASON THIS IS A MODULE AND NOT THREE join() CALLS
 *
 * Every assertion here is a way a hand-rolled .ics imports as garbage rather
 * than failing loudly: an unescaped comma splits one location into two values,
 * an unfolded long line is rejected outright, and "\n" instead of CRLF is the
 * one Outlook refuses.
 */

const BASE = {
  id: 8,
  title: "Fællesspisning",
  startsAt: "2026-09-12T15:00:00.000Z",
  endsAt: "2026-09-12T18:30:00.000Z",
  url: "https://theta.dk/begivenheder/8",
};

/** Unfold the file back into logical lines, the way a parser does. */
function logicalLines(ics: string): string[] {
  return ics.replace(/\r\n /g, "").split("\r\n").filter(Boolean);
}

const valueOf = (ics: string, prop: string) =>
  logicalLines(ics)
    .find((line) => line.startsWith(`${prop}:`))
    ?.slice(prop.length + 1);

describe("buildEventIcs", () => {
  it("writes a well-formed VEVENT with UTC times", () => {
    const ics = buildEventIcs(BASE, "da");
    const lines = logicalLines(ics);

    expect(lines[0]).toBe("BEGIN:VCALENDAR");
    expect(lines.at(-1)).toBe("END:VCALENDAR");
    expect(lines).toContain("VERSION:2.0");
    expect(lines).toContain("BEGIN:VEVENT");
    expect(lines).toContain("END:VEVENT");

    expect(valueOf(ics, "DTSTART")).toBe("20260912T150000Z");
    expect(valueOf(ics, "DTEND")).toBe("20260912T183000Z");
    expect(valueOf(ics, "SUMMARY")).toBe("Fællesspisning");
    expect(valueOf(ics, "URL")).toBe("https://theta.dk/begivenheder/8");
  });

  it("ends every line with CRLF, including the last", () => {
    const ics = buildEventIcs(BASE, "da");
    expect(ics.endsWith("\r\n")).toBe(true);
    // No bare LF anywhere: every \n in the file is the tail of a \r\n.
    expect(ics.replace(/\r\n/g, "")).not.toContain("\n");
  });

  it("gives an event with no end time an hour rather than no extent", () => {
    const ics = buildEventIcs({ ...BASE, endsAt: null }, "da");
    expect(valueOf(ics, "DTSTART")).toBe("20260912T150000Z");
    expect(valueOf(ics, "DTEND")).toBe("20260912T160000Z");
  });

  it("escapes the characters that would otherwise restructure a value", () => {
    const ics = buildEventIcs({
      ...BASE,
      // A comma separates VALUES in iCalendar: unescaped, this is two places.
      location: "Nørrebrogade 1, 2200 København",
      description: "Husk tallerken; og et glas\nVi starter præcis",
    }, "da");

    expect(valueOf(ics, "LOCATION")).toBe(
      "Nørrebrogade 1\\, 2200 København",
    );
    const description = valueOf(ics, "DESCRIPTION")!;
    expect(description).toContain("Husk tallerken\\; og et glas");
    // A real newline becomes the two-character escape, never a line break.
    expect(description).toContain("\\nVi starter præcis");
  });

  it("folds long lines at 75 octets so a long description still imports", () => {
    const ics = buildEventIcs({
      ...BASE,
      description: "æ".repeat(300),
    }, "da");

    // Physical lines — the ones a parser reads before unfolding.
    const encoder = new TextEncoder();
    for (const line of ics.split("\r\n")) {
      expect(encoder.encode(line).length).toBeLessThanOrEqual(75);
    }
    // And it still unfolds back to one value, multi-byte characters intact.
    expect(valueOf(ics, "DESCRIPTION")).toContain("æ".repeat(300));
  });

  it("carries a link back to the event in the description", () => {
    expect(valueOf(buildEventIcs(BASE, "da"), "DESCRIPTION")).toContain(
      "Se begivenheden: https://theta.dk/begivenheder/8",
    );
  });

  it("keeps the same UID across downloads, so re-importing updates one entry", () => {
    const first = valueOf(buildEventIcs(BASE, "da"), "UID");
    const second = valueOf(buildEventIcs({ ...BASE, title: "Omdøbt" }, "da"), "UID");
    expect(first).toBe("event-8@theta.dk");
    expect(second).toBe(first);
  });

  it("omits LOCATION rather than writing an empty one", () => {
    const lines = logicalLines(buildEventIcs({ ...BASE, location: "   " }, "da"));
    expect(lines.some((l) => l.startsWith("LOCATION"))).toBe(false);
  });
});

describe("icsFilename", () => {
  it("transliterates Danish letters instead of dropping them", () => {
    expect(icsFilename("Fællesspisning på Nørrebro", "da")).toBe(
      "faellesspisning-paa-noerrebro.ics",
    );
  });

  it("falls back rather than producing a bare extension", () => {
    expect(icsFilename("🎉🎉", "da")).toBe("begivenhed.ics");
  });
});
