import { describe, expect, it } from "vitest";
import { takeArrivals } from "../newArrivals";

describe("takeArrivals", () => {
  it("counts only newer items that count, after a first look (OSO-1339)", () => {
    const counts = (i: { id: number; mine?: boolean }) => !i.mine;
    const first = takeArrivals(null, [{ id: 5 }, { id: 6 }], counts);
    expect(first.fresh).toBe(0);
    const older = takeArrivals(first.seen, [{ id: 1 }, { id: 5 }, { id: 6 }], counts);
    expect(older.fresh).toBe(0);
    const next = takeArrivals(older.seen, [{ id: 1 }, { id: 5 }, { id: 6 }, { id: 7, mine: true }, { id: 8 }, { id: 9 }], counts);
    expect(next.fresh).toBe(2);
  });

  it("with `at`, an older stretch filled in later is not news", () => {
    const at = (i: { id: number; createdAt: string }) => i.createdAt;
    const first = takeArrivals(null, [{ id: 50, createdAt: "2026-11-16T11:59:00Z" }], () => true, at);
    const later = takeArrivals(
      first.seen,
      [
        { id: 50, createdAt: "2026-11-16T11:59:00Z" },
        { id: 80, createdAt: "2026-11-01T09:00:00Z" },
        { id: 90, createdAt: "2026-11-16T12:00:30Z" },
      ],
      () => true,
      at,
    );
    expect(later.fresh).toBe(1);
  });
});
