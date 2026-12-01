// @vitest-environment jsdom
import { describe, it, expect } from "vitest";
import { resolveOpen } from "../GroupExploreMapInner";
import type { GroupLocation, GroupPoint } from "@/lib/hooks/useGroups";

const group = { id: 9, slug: "9", name: "Strikkeklubben", imageUrl: null, imageUrl2x: null, cardImageUrl2x: null };
const at = (groupCount: number) =>
  [{ location: "kommune:0101", groupCount, group: groupCount === 1 ? group : null }] as unknown as GroupLocation[];

describe("what a search leaves open on the map", () => {
  it("a place's list stays a list while the place has several groups", () => {
    expect(resolveOpen({ place: "kommune:0101" }, at(3), "da")).toMatchObject({ kind: "place", token: "kommune:0101" });
  });

  it("a place narrowed to one group is that group's card", () => {
    expect(resolveOpen({ place: "kommune:0101" }, at(1), "da")).toMatchObject({ kind: "group", group: { id: 9 } });
  });

  it("closes what the search took away", () => {
    expect(resolveOpen({ place: "kommune:0101" }, [], "da")).toBeNull();
    expect(resolveOpen({ group: 9 }, at(3), "da")).toBeNull();
  });

  it("opens a pinned group by id, as the card a single-group place opens", () => {
    const pin = { ...group, id: 5, point: { lat: 55.5, lng: 12.5 } };
    const open = resolveOpen({ group: 5 }, at(3), "da", [pin] as unknown as GroupPoint[]);
    expect(open).toMatchObject({ kind: "group", group: { id: 5 } });
    expect(open && "latlng" in open && [open.latlng.lat, open.latlng.lng]).toEqual([55.5, 12.5]);
  });
});
