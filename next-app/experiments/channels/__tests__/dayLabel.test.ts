import { describe, it, expect } from "vitest";
import { clockTime, dayLabel, fullStamp, sameDay } from "../dayLabel";

const words = { today: "I dag", yesterday: "I går" };
const now = new Date(2026, 8, 28, 12, 0); // 28 Sep 2026, local time
const at = (y: number, mo: number, d: number, h = 9) => new Date(y, mo, d, h).toISOString();

describe("dayLabel", () => {
  it("says today and yesterday in words", () => {
    expect(dayLabel(at(2026, 8, 28), "da", words, now)).toBe("I dag");
    expect(dayLabel(at(2026, 8, 27), "da", words, now)).toBe("I går");
  });

  it("writes an older day out, capitalised, with the year only when it differs", () => {
    expect(dayLabel(at(2026, 4, 28), "da", words, now)).toBe("Torsdag 28. maj");
    expect(dayLabel(at(2025, 4, 28), "da", words, now)).toMatch(/2025/);
  });
});

describe("sameDay", () => {
  it("compares calendar days, not 24-hour spans", () => {
    expect(sameDay(at(2026, 8, 27, 23), at(2026, 8, 28, 1))).toBe(false);
    expect(sameDay(at(2026, 8, 28, 1), at(2026, 8, 28, 23))).toBe(true);
  });
});

describe("clockTime / fullStamp", () => {
  it("writes the clock alone, and the full date with it for the hover", () => {
    const iso = new Date(2026, 7, 31, 14, 5).toISOString();
    expect(clockTime(iso, "da")).toBe("14.05");
    expect(clockTime(iso, "en")).toBe("14:05");
    expect(fullStamp(iso, "da")).toBe("mandag den 31. august 2026 kl. 14.05");
  });
});
