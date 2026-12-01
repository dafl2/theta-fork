import { describe, expect, it } from "vitest";
import { eventSharePath, isStandalonePage } from "../standalonePages";

/** OSO-785: only an event's sign-up page goes without the header and the side menu. */
describe("isStandalonePage", () => {
  it("is the sign-up page of an event and nothing near it", () => {
    expect(isStandalonePage("/begivenheder/753258735973465/tilmeld")).toBe(true);
    expect(isStandalonePage("/begivenheder/8/tilmeld/")).toBe(true);
    expect(isStandalonePage("/begivenheder/8")).toBe(false);
    expect(isStandalonePage("/begivenheder/8/diskussion")).toBe(false);
    expect(isStandalonePage("/tilmelding/abc")).toBe(false);
  });

  it("is the launch page and its confirm link (OSO-1500)", () => {
    expect(isStandalonePage("/opret-faellesskab")).toBe(true);
    expect(isStandalonePage("/opret-faellesskab/")).toBe(true);
    expect(isStandalonePage("/opret-faellesskab/bekraeft/k1.abc")).toBe(true);
    expect(isStandalonePage("/opret-faellesskab/bekraeft")).toBe(false);
    expect(isStandalonePage("/opret-faellesskab/andet")).toBe(false);
    expect(isStandalonePage("/grupper/opret")).toBe(false);
  });

  it("is the consent page of a connected app (/forbind/[uid])", () => {
    expect(isStandalonePage("/forbind/Ikt-PKN_cx")).toBe(true);
    expect(isStandalonePage("/forbind")).toBe(false);
    expect(isStandalonePage("/forbindelser")).toBe(false);
  });
});

/** OSO-1082: "Del" shares the sign-up page until the event is over. */
describe("eventSharePath", () => {
  const now = Date.parse("2026-10-20T12:00:00Z");
  const event = { id: 8, openSignup: true, startsAt: "2026-10-20T10:00:00Z", endsAt: "2026-10-20T14:00:00Z" };

  it("is the sign-up page while the event is on or ahead", () => {
    expect(eventSharePath(event, now)).toBe("/begivenheder/8/tilmeld");
  });

  it("is the event page once it is over, by its end or, without one, its start", () => {
    expect(eventSharePath({ ...event, endsAt: "2026-10-20T11:00:00Z" }, now)).toBe("/begivenheder/8");
    expect(eventSharePath({ ...event, endsAt: null }, now)).toBe("/begivenheder/8");
  });

  it("is the event page without open sign-up", () => {
    expect(eventSharePath({ ...event, openSignup: false }, now)).toBe("/begivenheder/8");
  });
});
