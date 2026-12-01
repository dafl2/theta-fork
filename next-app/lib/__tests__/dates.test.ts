import { describe, it, expect } from "vitest";
import { eventWhen, formatCompactDateTime, formatDate, formatFullDate, formatMonthYear } from "../dates";

/**
 * THE MONTH BOUNDARY IS THE WHOLE POINT.
 *
 * `formatMonthYear` feeds `GroupInfoSidebar`, which is server-rendered from
 * the group layout's seed AND hydrated in the browser. An instant late on the
 * last day of a month falls in different months in UTC and in Copenhagen, so
 * a local-zone formatting renders one month into the HTML and the other after
 * hydration — a React text mismatch, and a wrong month on the first paint.
 * Pinning the zone is what makes the answer the same on both sides, whatever
 * the machine is set to.
 */
describe("formatMonthYear", () => {
  it("reads the month in Theta's zone, not the machine's", () => {
    // 00:30 on 1 September in Copenhagen; still August in UTC.
    expect(formatMonthYear("2026-08-31T22:30:00Z", "da")).toBe("september 2026");
  });

  it("writes the month in lowercase Danish", () => {
    expect(formatMonthYear("2024-03-15T12:00:00Z", "da")).toBe("marts 2024");
  });

  it("writes the month capitalised in English", () => {
    expect(formatMonthYear("2024-03-15T12:00:00Z", "en")).toBe("March 2024");
  });
});

describe("formatMonthYear in Greenlandic", () => {
  it("puts the Greenlandic month and the year in the locative, for a sentence", () => {
    expect(formatMonthYear("2024-03-15T12:00:00Z", "kl")).toBe("marsimi 2024-mi");
    expect(formatMonthYear("2025-08-15T12:00:00Z", "kl")).toBe("aggustimi 2025-mi");
    expect(formatMonthYear("2026-08-31T22:30:00Z", "kl")).toBe("septembarimi 2026-mi");
  });
});

/** A standalone Greenlandic date is the Danish one (Naja, 2026-10-08) after a Greenlandic weekday. */
describe("formatFullDate in Greenlandic", () => {
  it("writes the Danish day and month, with the Greenlandic weekday", () => {
    expect(formatFullDate("2026-10-11T13:00:00Z", "kl", "Europe/Copenhagen")).toBe("sapaat 11. oktober 2026");
  });
});

/** `TimeAgo`'s date past two weeks (OSO-857) renders on both sides too. */
describe("formatDate", () => {
  it("reads the day and the year in Theta's zone, not the machine's", () => {
    // 00:30 on 1 January 2026 in Copenhagen; still 2025 in UTC.
    const now = Date.parse("2026-03-01T12:00:00Z");
    expect(formatDate("2025-12-31T23:30:00Z", "da", now)).toBe("1. januar");
    expect(formatDate("2025-12-31T22:30:00Z", "da", now)).toBe("31. december 2025");
  });

  it("answers \"\" rather than throwing on a date it cannot read", () => {
    expect(formatDate("not a date", "da")).toBe("");
  });
});

/** OSO-1490: the side menu said "tirs. 12. jan. · 09.30" for a date next January. */
describe("formatCompactDateTime", () => {
  const now = Date.parse("2026-11-12T12:00:00Z");

  it("leaves this year's year out", () => {
    expect(formatCompactDateTime("2026-11-17T08:30:00Z", "da", now)).toBe("tirs. 17. nov. · 09.30");
  });

  it("writes another year, in Theta's zone", () => {
    expect(formatCompactDateTime("2027-01-12T08:30:00Z", "da", now)).toBe("tirs. 12. jan. 2027 · 09.30");
    // 23:30 UTC on 31 Dec is already 1 January 2027 in Copenhagen.
    expect(formatCompactDateTime("2026-12-31T23:30:00Z", "da", now)).toBe("fre. 1. jan. 2027 · 00.30");
  });

  it("answers \"\" rather than throwing on a date it cannot read", () => {
    expect(formatCompactDateTime("not a date", "da", now)).toBe("");
  });
});

/** OSO-1281: an event next year said only "fredag 5. november", like this year's. */
describe("eventWhen", () => {
  it("writes the year, in Theta's zone", () => {
    // 23:30 UTC on 4 Nov is already Friday 5 Nov in Copenhagen.
    expect(eventWhen("2027-11-04T23:30:00Z", null, "da")).toBe("fredag d. 5. november 2027 kl. 00.30");
  });

  it("gives a same-day end as a time and another day in full", () => {
    expect(eventWhen("2027-11-05T16:00:00Z", "2027-11-05T18:30:00Z", "da")).toBe(
      "fredag d. 5. november 2027 kl. 17.00 – 19.30",
    );
    expect(eventWhen("2027-11-05T16:00:00Z", "2027-11-06T09:00:00Z", "da")).toBe(
      "fredag d. 5. november 2027 kl. 17.00 – lørdag d. 6. november 2027 kl. 10.00",
    );
  });
});
