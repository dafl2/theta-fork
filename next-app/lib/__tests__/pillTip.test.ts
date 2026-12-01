// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";
import { countPillTipShown, endPillTip, noteYourRowUsed, pillTipDue } from "../pillTip";

/** The double-tap tip (Thea, 2026-11-24): after the "Dig" row, 3 openings, until OK or a double tap. */
describe("pillTip", () => {
  beforeEach(() => localStorage.clear());

  it("is not due before the reader has used a Dig row", () => {
    expect(pillTipDue()).toBe(false);
  });

  it("is due for three openings after the Dig row, then not", () => {
    noteYourRowUsed();
    for (let i = 0; i < 3; i++) {
      expect(pillTipDue()).toBe(true);
      countPillTipShown();
    }
    expect(pillTipDue()).toBe(false);
  });

  it("ends at OK or a double tap, and a later Dig row does not bring it back", () => {
    noteYourRowUsed();
    endPillTip();
    expect(pillTipDue()).toBe(false);
    noteYourRowUsed();
    expect(pillTipDue()).toBe(false);
  });
});
