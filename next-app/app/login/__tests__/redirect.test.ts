import { describe, expect, it } from "vitest";
import { redirectQuery, safeRedirect } from "../redirect";

describe("safeRedirect", () => {
  it("keeps a same-site path", () => {
    expect(safeRedirect("/grupper/haven?x=1")).toBe("/grupper/haven?x=1");
  });

  it("sends anything that could leave the site to the feed", () => {
    for (const r of [
      null,
      "",
      "https://evil.example",
      "//evil.example",
      "/.//evil.example",
      "/..//evil.example",
      "/\\evil.example",
      "/\t/evil.example",
      "/\n/evil.example",
      "feed",
    ]) {
      expect(safeRedirect(r)).toBe("/feed");
    }
  });
});

describe("redirectQuery", () => {
  it("carries the redirect between login pages, encoded", () => {
    expect(redirectQuery("/a?b=c")).toBe("?redirect=%2Fa%3Fb%3Dc");
    expect(redirectQuery(null)).toBe("");
  });
});
