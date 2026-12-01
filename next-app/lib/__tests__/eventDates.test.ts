import { describe, it, expect } from "vitest";
import {
  composeEnd,
  endBeforeStart,
  repeatUntilProblem,
  seriesDateCount,
  splitEnd,
  startsInPast,
  toLocalDatetime,
} from "../eventDates";

/** OSO-996: the end is a time on the start's day, by default. */
describe("composeEnd", () => {
  it("puts a same-day end time on the start's date", () => {
    expect(
      composeEnd("2030-01-10T18:00", { endOtherDay: false, endTime: "21:30", endsAt: "" }),
    ).toBe("2030-01-10T21:30");
    // The start's date moved; the end is still a time on it.
    expect(
      composeEnd("2030-01-17T18:00", { endOtherDay: false, endTime: "21:30", endsAt: "" }),
    ).toBe("2030-01-17T21:30");
  });

  it("is no end without a time, or without a start to stand on", () => {
    expect(composeEnd("2030-01-10T18:00", { endOtherDay: false, endTime: "", endsAt: "" })).toBe("");
    expect(composeEnd("", { endOtherDay: false, endTime: "21:30", endsAt: "" })).toBe("");
  });

  it("takes a full end as it is on another day", () => {
    expect(
      composeEnd("2030-01-10T18:00", {
        endOtherDay: true,
        endTime: "21:30",
        endsAt: "2030-01-12T02:00",
      }),
    ).toBe("2030-01-12T02:00");
  });
});

describe("splitEnd", () => {
  it("opens an end on the start's day as a time", () => {
    expect(splitEnd("2030-01-10T18:00", "2030-01-10T21:30")).toEqual({
      endOtherDay: false,
      endTime: "21:30",
      endsAt: "",
    });
  });

  it("opens an end on another day as a full end", () => {
    expect(splitEnd("2030-01-10T22:00", "2030-01-11T02:00")).toMatchObject({
      endOtherDay: true,
      endsAt: "2030-01-11T02:00",
    });
  });

  it("opens no end as an empty time", () => {
    expect(splitEnd("2030-01-10T18:00", "")).toEqual({ endOtherDay: false, endTime: "", endsAt: "" });
  });
});

describe("endBeforeStart", () => {
  it("refuses an end before the start, and lets a zero-length event be", () => {
    expect(endBeforeStart("2030-01-10T18:00", "2030-01-10T17:59")).toBe(true);
    expect(endBeforeStart("2030-01-10T18:00", "2030-01-10T18:00")).toBe(false);
    expect(endBeforeStart("2030-01-10T18:00", "2030-01-10T18:01")).toBe(false);
  });

  it("says nothing while either is empty or unreadable", () => {
    expect(endBeforeStart("2030-01-10T18:00", "")).toBe(false);
    expect(endBeforeStart("", "2030-01-10T17:00")).toBe(false);
    expect(endBeforeStart("2030-01-10T18:00", "20300-01-01T18:00")).toBe(false);
  });
});

describe("toLocalDatetime", () => {
  it("writes a four-digit year, which is all a datetime-local takes", () => {
    expect(toLocalDatetime("0202-10-10T20:00")).toBe("0202-10-10T20:00");
  });
});

describe("startsInPast", () => {
  const now = new Date("2030-01-10T12:00").getTime();
  it("is true only for a readable start before now", () => {
    expect(startsInPast("2016-12-11T18:00", now)).toBe(true);
    expect(startsInPast("2030-01-10T12:30", now)).toBe(false);
    expect(startsInPast("", now)).toBe(false);
    expect(startsInPast("20300-01-01T18:00", now)).toBe(false);
  });
});

/** OSO-1283 (review round 1): the series' dates as the server makes them. */
describe("seriesDateCount / repeatUntilProblem", () => {
  it("counts every 1st, 2nd and 3rd week and the monthly weekday position", () => {
    expect(seriesDateCount("2026-11-10", "weekly", "2027-11-10")).toBe(53);
    expect(seriesDateCount("2026-11-03", "biweekly", "2026-12-01")).toBe(3);
    expect(seriesDateCount("2026-11-03", "triweekly", "2026-12-15")).toBe(3);
    // 5th Tuesday: 29 Dec 2026, none in Jan or Feb 2027, 30 Mar 2027.
    expect(seriesDateCount("2026-12-29", "monthly", "2027-03-29")).toBe(1);
    expect(seriesDateCount("2026-12-29", "monthly", "2027-03-30")).toBe(2);
  });

  it("refuses an end outside the year, or one that leaves a single date", () => {
    expect(repeatUntilProblem("2026-11-10T18:00", "weekly", "2026-11-10")).toBe("range");
    expect(repeatUntilProblem("2026-11-10T18:00", "weekly", "2027-11-11")).toBe("range");
    expect(repeatUntilProblem("2026-11-10T18:00", "weekly", "2026-11-16")).toBe("oneDate");
    expect(repeatUntilProblem("2026-11-10T18:00", "weekly", "2026-11-17")).toBeNull();
  });
});
