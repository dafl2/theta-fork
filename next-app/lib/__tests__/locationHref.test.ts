import { describe, expect, it } from "vitest";
import { locationHref } from "../locationHref";

describe("locationHref", () => {
  it("gives a bare host https://, keeps a port, and encodes what the browser would", () => {
    expect(locationHref("albumklubben.dk")).toBe("https://albumklubben.dk/");
    expect(locationHref(" localhost:8080/kort ")).toBe("https://localhost:8080/kort");
    expect(locationHref("https://www.google.com/maps/search/Thoravej 29")).toBe(
      "https://www.google.com/maps/search/Thoravej%2029",
    );
  });

  it("is no link for another scheme, an e-mail address or nothing", () => {
    for (const raw of ["javascript:alert(1)", "mailto:a@b.dk", "kontakt@albumklubben.dk", "geo:55.6,12.5", "", null]) {
      expect(locationHref(raw), String(raw)).toBeNull();
    }
  });
});
