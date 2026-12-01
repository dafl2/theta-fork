import { describe, expect, it } from "vitest";
import { placePatch } from "../point";

/** OSO-1329: what a group form sends for its one Placering field. */
const P = { lat: 56.15, lng: 10.2 };
const Q = { lat: 55.7, lng: 12.5 };

describe("placePatch", () => {
  it("sends nothing when nothing changed", () => {
    expect(placePatch({ baseLocation: "kommune:0751", point: P }, { baseLocation: "kommune:0751", point: { ...P } })).toEqual({});
    expect(placePatch({ baseLocation: "region:1081", point: null }, { baseLocation: "region:1081", point: null })).toEqual({});
  });

  it("sends a new or moved pin alone", () => {
    expect(placePatch({ baseLocation: "region:1081", point: P }, { baseLocation: "region:1081", point: null })).toEqual({ point: P });
    expect(placePatch({ baseLocation: "kommune:0751", point: Q }, { baseLocation: "kommune:0751", point: P })).toEqual({ point: Q });
  });

  it("sends an area with point: null", () => {
    expect(placePatch({ baseLocation: "region:1081", point: null }, { baseLocation: "kommune:0751", point: P })).toEqual({
      baseLocation: "region:1081",
      point: null,
    });
    expect(placePatch({ baseLocation: null, point: null }, { baseLocation: "region:1081", point: null })).toEqual({
      baseLocation: null,
      point: null,
    });
  });

  it("sends a removed pin as point: null, with the kommune it leaves", () => {
    expect(placePatch({ baseLocation: "kommune:0751", point: null }, { baseLocation: "kommune:0751", point: P })).toEqual({
      baseLocation: "kommune:0751",
      point: null,
    });
  });
});
