import { describe, it, expect, beforeEach } from "vitest";
import {
  cachedGroupCount,
  cachedGroupLocationFacets,
  forgetGroupLocationFacets,
  rememberGroupCount,
  rememberGroupLocationFacets,
} from "../src/modules/groups/location-facet-cache.ts";

const rows = [{ location: "kommune:0101", groupCount: 3 }] as Parameters<typeof rememberGroupLocationFacets>[2];

beforeEach(() => forgetGroupLocationFacets());

describe("the location facet cache", () => {
  it("keeps the plain map's entry however many searches come after it", () => {
    rememberGroupLocationFacets(null, undefined, rows);
    for (let i = 0; i < 2000; i++) rememberGroupLocationFacets(null, undefined, rows, `term${i}`);
    expect(cachedGroupLocationFacets(null, undefined)).toBe(rows);
  });

  it("refreshes an entry already there without throwing another out", () => {
    for (let i = 0; i < 256; i++) rememberGroupLocationFacets(null, undefined, rows, `t${i}`);
    rememberGroupLocationFacets(null, undefined, rows, "t5");
    expect(cachedGroupLocationFacets(null, undefined, "t0")).toBe(rows);
  });

  it("reads a search case-blind, as the search matches", () => {
    rememberGroupLocationFacets(null, undefined, rows, "Strik");
    expect(cachedGroupLocationFacets(null, undefined, "strik")).toBe(rows);
  });
});

describe("the group count cache", () => {
  it("keeps the plain count however many searched counts come after it", () => {
    rememberGroupCount(null, undefined, { total: 9, withoutLocation: 2 });
    for (let i = 0; i < 2000; i++) rememberGroupCount(null, undefined, { total: 1, withoutLocation: 0 }, `term${i}`);
    expect(cachedGroupCount(null, undefined)).toEqual({ total: 9, withoutLocation: 2 });
  });

  it("is dropped with the facets when a group moves", () => {
    rememberGroupCount(null, undefined, { total: 9, withoutLocation: 2 });
    forgetGroupLocationFacets();
    expect(cachedGroupCount(null, undefined)).toBeNull();
  });
});
