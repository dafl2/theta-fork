import { beforeEach, describe, it, expect } from "vitest";
import {
  readGrupperUrl,
  writeGrupperUrl,
  DEFAULT_SORT,
  cameFromList,
  listHref,
  noteGrupperUrlWritten,
  __resetGrupperUrl,
} from "../grupperUrl";
import { __resetRouteHistory, markPopNavigation, recordRoute } from "../routeHistory";

const read = (qs: string) => readGrupperUrl(new URLSearchParams(qs));

describe("grupperUrl", () => {
  it("plain /grupper is the defaults, and the defaults write nothing", () => {
    const state = read("");
    expect(state).toEqual({ view: "grid", q: "", sort: DEFAULT_SORT, publicOnly: false, at: null, open: null });
    expect(DEFAULT_SORT).toBe("recommended");
    expect(writeGrupperUrl(state)).toBe("");
  });

  it("reads an old ?sort=favourite (Mest aktive) as the default, Anbefalet (OSO-1430)", () => {
    expect(read("sort=favourite").sort).toBe("recommended");
    expect(writeGrupperUrl(read("sort=favourite"))).toBe("");
    expect(read("sort=recommended").sort).toBe("recommended");
  });

  it("keeps Kun offentlige as ?offentlige=1, written only when on, in the grid and on the map", () => {
    expect(read("offentlige=1").publicOnly).toBe(true);
    expect(read("offentlige=0").publicOnly).toBe(false);
    expect(read("").publicOnly).toBe(false);
    expect(writeGrupperUrl({ ...read(""), publicOnly: true })).toBe("?offentlige=1");
    expect(writeGrupperUrl(read("view=map&offentlige=1"))).toBe("?view=map&offentlige=1");
  });

  it("round-trips a shared map link, readable", () => {
    const qs = "?view=map&q=strik&sort=largest&offentlige=1&at=55.4700,11.7900,11&place=postnummer:4100";
    expect(writeGrupperUrl(read(qs))).toBe(qs);
    expect(read("view=map&group=9").open).toEqual({ group: 9 });
  });

  it("reads Native's ?kort=1 as the map, and an old ?location= as the map with that place open", () => {
    expect(read("kort=1").view).toBe("map");
    expect(writeGrupperUrl(read("location=kommune:0101"))).toBe("?view=map&place=kommune:0101");
  });

  it("writes the map's position and open item in the map view only", () => {
    const state = read("view=map&at=55,11,9&place=kommune:0101");
    expect(writeGrupperUrl({ ...state, view: "grid" })).toBe("");
  });

  it("ignores a sort or position it cannot read", () => {
    expect(read("sort=nonsense").sort).toBe(DEFAULT_SORT);
    expect(read("at=abc").at).toBeNull();
  });
});

describe("cameFromList (OSO-1230)", () => {
  beforeEach(() => {
    __resetRouteHistory();
    __resetGrupperUrl();
  });

  it("answers yes on the way in from the list, before and after the arrival is recorded", () => {
    recordRoute("/grupper");
    expect(cameFromList("haven", "/grupper/haven")).toBe(true);
    recordRoute("/grupper/haven");
    expect(cameFromList("haven", "/grupper/haven")).toBe(true);
  });

  it("asks about the page shown, so a tab opened straight from the list counts too", () => {
    recordRoute("/grupper");
    recordRoute("/grupper/haven/medlemmer");
    expect(cameFromList("haven", "/grupper/haven/medlemmer")).toBe(true);
  });

  it("answers yes for a card drawn while the group is still on its way, under the list's address", () => {
    recordRoute("/");
    recordRoute("/grupper");
    expect(cameFromList("haven", "/grupper")).toBe(true);
  });

  it("keeps the answer through the group's own pages and a step back from them", () => {
    recordRoute("/grupper");
    recordRoute("/grupper/haven");
    expect(cameFromList("haven", "/grupper/haven")).toBe(true);
    // A post page has no card; back from it, the card mounts again.
    recordRoute("/grupper/haven/opslag/42");
    markPopNavigation("/grupper/haven");
    recordRoute("/grupper/haven");
    expect(cameFromList("haven", "/grupper/haven")).toBe(true);
    // Followed by a link from one of the group's own pages.
    recordRoute("/grupper/haven/opslag/43");
    recordRoute("/grupper/haven/om");
    expect(cameFromList("haven", "/grupper/haven/om")).toBe(true);
  });

  it("keeps it for a group left for another and stepped back to", () => {
    recordRoute("/grupper");
    recordRoute("/grupper/haven");
    expect(cameFromList("haven", "/grupper/haven")).toBe(true);
    recordRoute("/grupper/haven/undergrupper");
    recordRoute("/grupper/kompost");
    expect(cameFromList("kompost", "/grupper/kompost")).toBe(false);
    markPopNavigation("/grupper/haven/undergrupper");
    recordRoute("/grupper/haven/undergrupper");
    expect(cameFromList("haven", "/grupper/haven/undergrupper")).toBe(true);
  });

  it("forgets it when the reader arrives at the group from anywhere else", () => {
    recordRoute("/grupper");
    recordRoute("/grupper/haven");
    expect(cameFromList("haven", "/grupper/haven")).toBe(true);
    recordRoute("/");
    recordRoute("/grupper/haven");
    expect(cameFromList("haven", "/grupper/haven")).toBe(false);
    expect(cameFromList("andre", "/grupper/andre")).toBe(false);
  });

  it("answers no on a fresh load, which knows nothing", () => {
    expect(cameFromList("haven", "/grupper/haven")).toBe(false);
  });

  it("leads to the list as the page last wrote it", () => {
    expect(listHref()).toBe("/grupper");
    noteGrupperUrlWritten("?view=map&q=strik");
    expect(listHref()).toBe("/grupper?view=map&q=strik");
  });
});
