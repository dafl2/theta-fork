import { describe, it, expect } from "vitest";
import { formatDistance } from "../distance";

describe("formatDistance", () => {
  it("rounds to 50 m below a kilometre", () => {
    expect(formatDistance(349, false, "da")).toBe("350 m");
    expect(formatDistance(20, false, "da")).toBe("0 m");
  });
  it("rounds BEFORE choosing the unit", () => {
    expect(formatDistance(990, false, "da")).toBe("1,0 km");
    expect(formatDistance(9990, false, "da")).toBe("10 km");
  });
  it("rounds tenths of a km, not floors them", () => {
    expect(formatDistance(2350, false, "da")).toBe("2,4 km");
    expect(formatDistance(2350, false, "en")).toBe("2.4 km");
    expect(formatDistance(9950, false, "da")).toBe("10 km");
  });
  it("uses one decimal from 1 to 10 km and whole km from 10", () => {
    expect(formatDistance(2340, false, "da")).toBe("2,3 km");
    expect(formatDistance(14400, false, "da")).toBe("14 km");
  });
  it("prefixes approximate distances with the locale's word", () => {
    expect(formatDistance(2340, true, "da")).toBe("ca. 2,3 km");
    expect(formatDistance(2340, true, "en")).toBe("approx. 2.3 km");
    expect(formatDistance(2340, true, "kl")).toBe("ca. 2,3 km");
  });
  it("uses a decimal point in English", () => {
    expect(formatDistance(2340, false, "en")).toBe("2.3 km");
    expect(formatDistance(2340, false, "kl")).toBe("2,3 km");
  });
});
