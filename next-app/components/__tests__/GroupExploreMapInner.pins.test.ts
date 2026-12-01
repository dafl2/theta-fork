// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { resultPoints, showNoResults } from "../GroupExploreMapInner";
import type { GroupLocation, GroupPoint } from "@/lib/hooks/useGroups";

const pin = { id: 5, point: { lat: 55.5, lng: 12.5 } } as unknown as GroupPoint;
const place = { location: "kommune:0101", groupCount: 2, group: null } as unknown as GroupLocation;

describe("a search that finds only pinned groups", () => {
  it("is not 'no groups found'", () => {
    expect(showNoResults("strik", [], [pin])).toBe(false);
    expect(showNoResults("strik", [place], [])).toBe(false);
    expect(showNoResults("strik", [], [])).toBe(true);
    expect(showNoResults("", [], [])).toBe(false);
  });

  it("is a point the off-screen arrow can point at", () => {
    const pts = resultPoints([], [pin], "da");
    expect(pts.map((p) => [p.lat, p.lng])).toEqual([[55.5, 12.5]]);
    expect(resultPoints([place], [pin], "da")).toHaveLength(2);
  });
});
