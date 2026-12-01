import { describe, expect, it } from "vitest";
import boundaries from "../src/modules/places/boundaries.json" with { type: "json" };
import { areaCentre, areaTier, areasAt } from "../src/modules/places/areas.js";

type Shape = { bbox: number[]; c: [number, number]; polys: number[][][][] };
const shapes = boundaries as unknown as Record<string, Shape>;

// Independent even-odd check, so the coast test can prove the point is outside every polygon.
const inPoly = (poly: number[][][], lng: number, lat: number) => {
  let odd = false;
  for (const ring of poly) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i] as [number, number];
      const [xj, yj] = ring[j] as [number, number];
      if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) odd = !odd;
    }
  }
  return odd;
};

const aarhus = { lat: 56.1527, lng: 10.2039 };
const kattegat = { lat: 56.5, lng: 11.5 };

describe("areasAt", () => {
  it("lists tokens most specific first at Aarhus Rådhus", () => {
    expect(areasAt(aarhus)).toEqual(["postnummer:8000", "kommune:0751", "region:1082", "land:dk"]);
  });
  it("finds Copenhagen, Rønne and Skagen", () => {
    expect(areasAt({ lat: 55.6761, lng: 12.5683 })).toEqual(expect.arrayContaining(["kommune:0101", "region:1084"]));
    expect(areasAt({ lat: 55.1009, lng: 14.7066 })).toEqual(
      expect.arrayContaining(["postnummer:3700", "kommune:0400", "region:1084"]),
    );
    expect(areasAt({ lat: 57.7209, lng: 10.5839 })).toEqual(expect.arrayContaining(["kommune:0813", "region:1081"]));
  });
  it("is empty outside Denmark", () => {
    expect(areasAt(kattegat)).toEqual([]);
    expect(areasAt({ lat: 55.605, lng: 13.0038 })).toEqual([]);
    expect(areasAt({ lat: 54.7937, lng: 9.4469 })).toEqual([]);
  });
  it("uses the nearest kommune within 1 km of the simplified coast", () => {
    const p = { lat: 56.1585, lng: 10.2235 };
    const containing = Object.entries(shapes).filter(([, s]) =>
      s.polys.some((poly) => inPoly(poly, p.lng, p.lat)),
    );
    expect(containing).toEqual([]);
    const areas = areasAt(p);
    expect(areas).toContain("kommune:0751");
    expect(areas.some((t) => t.startsWith("postnummer:"))).toBe(false);
  });
});

describe("areaCentre / areaTier", () => {
  it("returns a centre inside its own kommune, null for land and unknown", () => {
    const [lat, lng] = shapes["kommune:0751"]!.c;
    expect(areaCentre("kommune:0751")).toEqual({ lat, lng });
    expect(areasAt(areaCentre("kommune:0751")!)).toContain("kommune:0751");
    expect(areaCentre("land:dk")).toBeNull();
    expect(areaCentre("kommune:9999")).toBeNull();
  });
  it("ranks tiers", () => {
    expect(["postnummer:8000", "kommune:0751", "region:1082", "land:dk"].map(areaTier)).toEqual([0, 1, 2, 3]);
  });
});
