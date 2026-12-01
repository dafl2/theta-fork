import { describe, expect, it } from "vitest";
import { linkProblem, linksBody, linksDiffer, profileLinkBrand, profileLinkText, type ProfileLinkDraft } from "../profileLinks";

const draft = (url: string, label = ""): ProfileLinkDraft => ({ key: url, url, label });

describe("profile links (OSO-1290)", () => {
  it("reads a link without a title as its host and path", () => {
    expect(profileLinkText("https://www.eksempel.dk/")).toBe("eksempel.dk");
    expect(profileLinkText("https://eksempel.dk/om-mig/")).toBe("eksempel.dk/om-mig");
    expect(profileLinkText("http://eksempel.dk/s?q=1")).toBe("eksempel.dk/s?q=1");
    expect(profileLinkText("https://eksempel.dk/r%C3%B8d")).toBe("eksempel.dk/rød");
  });

  it("finds a site's mark by its domain or a subdomain of it, and none for anything else", () => {
    expect(profileLinkBrand("https://dk.linkedin.com/in/x")).toBe("linkedin");
    expect(profileLinkBrand("https://youtu.be/abc")).toBe("youtube");
    expect(profileLinkBrand("https://twitter.com/x")).toBe("x");
    expect(profileLinkBrand("https://notlinkedin.com/")).toBeNull();
    expect(profileLinkBrand("https://linkedin.com.evil.dk/")).toBeNull();
    expect(profileLinkBrand("https://eksempel.dk/")).toBeNull();
    expect(profileLinkBrand("ikke en adresse")).toBeNull();
  });

  it("flags only what the server would refuse, and not an empty row", () => {
    expect(linkProblem(draft("eksempel.dk"))).toBeNull();
    expect(linkProblem(draft("   "))).toBeNull();
    for (const bad of ["javascript:alert(1)", "data:text/html,x", "mailto:a@b.dk", "a@b.dk"]) {
      expect(linkProblem(draft(bad)), bad).toBe("invalid");
    }
    expect(linkProblem(draft("", "Min side"))).toBe("missing");
    // The cap is on the stored form: 80 ø are 480 characters once encoded.
    expect(linkProblem(draft(`eksempel.dk/${"ø".repeat(80)}`))).toBeNull();
    expect(linkProblem(draft(`eksempel.dk/${"ø".repeat(81)}`))).toBe("tooLong");
  });

  it("tells a changed list from the stored one, in order", () => {
    const a = [{ url: "https://a.dk/", label: null }, { url: "https://b.dk/", label: "B" }];
    expect(linksDiffer(a, a.map((l) => ({ ...l })))).toBe(false);
    expect(linksDiffer(a, [a[1]!, a[0]!])).toBe(true);
    expect(linksDiffer(a, [a[0]!, { ...a[1]!, label: null }])).toBe(true);
    expect(linksDiffer(a, [a[0]!])).toBe(true);
    expect(linksDiffer([], [])).toBe(false);
  });

  it("sends every row but a wholly empty one, trimmed, a blank title as none", () => {
    expect(linksBody([draft(" eksempel.dk ", "  "), draft(""), draft("b.dk", " B ")])).toEqual([
      { url: "eksempel.dk", label: null },
      { url: "b.dk", label: "B" },
    ]);
  });
});
