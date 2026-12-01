import { describe, it, expect } from "vitest";
import { routeHref } from "../routeHref";

describe("routeHref", () => {
  it("is OpenStreetMap's directions to the pin, coordinates as given", () => {
    expect(routeHref({ lat: 56.1527, lng: 10.2039 })).toBe(
      "https://www.openstreetmap.org/directions?to=56.1527,10.2039",
    );
  });
});
