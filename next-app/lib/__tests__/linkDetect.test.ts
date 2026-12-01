import { describe, expect, it } from "vitest";
import {
  findAllUrls,
  findFirstLinkInHtml,
  findFirstUrl,
  isInternalThetaUrl,
  sameLinkTarget,
} from "../linkDetect";

describe("findFirstUrl", () => {
  it("finds a plain link", () => {
    expect(findFirstUrl("se her https://www.dr.dk/nyheder tak")).toBe(
      "https://www.dr.dk/nyheder",
    );
  });

  it("returns only the FIRST link", () => {
    expect(findFirstUrl("https://a.dk og https://b.dk")).toBe("https://a.dk");
  });

  it("drops trailing sentence punctuation", () => {
    expect(findFirstUrl("læs https://dr.dk/nyheder.")).toBe("https://dr.dk/nyheder");
    expect(findFirstUrl("(https://dr.dk/nyheder)")).toBe("https://dr.dk/nyheder");
  });

  it("keeps balanced brackets that belong to the url", () => {
    expect(findFirstUrl("https://da.wikipedia.org/wiki/Metropolis_(film)")).toBe(
      "https://da.wikipedia.org/wiki/Metropolis_(film)",
    );
  });

  it("ignores a markdown IMAGE, which the author already sees inline", () => {
    expect(findFirstUrl("![et billede](https://cdn.dk/a.jpg)")).toBeNull();
  });

  it("still previews a markdown LINK, which the author chose to share", () => {
    expect(findFirstUrl("[artiklen](https://dr.dk/nyheder)")).toBe(
      "https://dr.dk/nyheder",
    );
  });

  it("ignores links inside code", () => {
    expect(findFirstUrl("`curl https://dr.dk`")).toBeNull();
    expect(findFirstUrl("```\nhttps://dr.dk\n```")).toBeNull();
  });

  it("is null for text with no link, and for a bare scheme", () => {
    expect(findFirstUrl("ingen links her")).toBeNull();
    expect(findFirstUrl("https://")).toBeNull();
  });

  it("de-duplicates in findAllUrls but keeps order", () => {
    expect(findAllUrls("https://a.dk https://b.dk https://a.dk")).toEqual([
      "https://a.dk",
      "https://b.dk",
    ]);
  });
});

describe("isInternalThetaUrl", () => {
  it("recognises the three shapes the server also resolves", () => {
    expect(isInternalThetaUrl("/grupper/albumklubben")).toBe(true);
    expect(isInternalThetaUrl("/grupper/albumklubben/opslag/42")).toBe(true);
    expect(isInternalThetaUrl("/opslag/42")).toBe(true);
    expect(isInternalThetaUrl("/begivenheder/7")).toBe(true);
    expect(isInternalThetaUrl("https://stage.theta.dk/opslag/42")).toBe(true);
  });

  it("does not treat a group SUB-PAGE as a shareable thing", () => {
    expect(isInternalThetaUrl("/grupper/albumklubben/medlemmer")).toBe(false);
    expect(isInternalThetaUrl("/grupper/albumklubben/admin")).toBe(false);
  });

  it("is false for somebody else's site and for junk", () => {
    expect(isInternalThetaUrl("https://www.dr.dk/nyheder")).toBe(false);
    expect(isInternalThetaUrl("slet ikke en url")).toBe(false);
  });
});

describe("findFirstLinkInHtml", () => {
  it("reads the first absolute href", () => {
    expect(
      findFirstLinkInHtml('<p>hej <a href="https://dr.dk/x">dr.dk/x</a></p>'),
    ).toBe("https://dr.dk/x");
  });

  it("ignores an image src, which is not a shared link", () => {
    expect(findFirstLinkInHtml('<p><img src="https://cdn.dk/a.jpg"></p>')).toBeNull();
  });

  it("ignores a mention anchor", () => {
    expect(
      findFirstLinkInHtml('<a class="mention" href="https://t.dk/profil/n">@n</a>'),
    ).toBeNull();
  });

  it("ignores relative in-app navigation", () => {
    expect(findFirstLinkInHtml('<a href="/grupper/x">x</a>')).toBeNull();
  });
});

/**
 * The dismissed-preview comparison — OSO-568.
 *
 * The composer holds the url the author typed; the published body holds what
 * the renderer wrote into an `href` and the markup then escaped. A plain `===`
 * between the two would let a dismissed card return for any link with a query
 * string or a non-ASCII path in it, which is a large share of what gets shared.
 */
describe("sameLinkTarget", () => {
  it("matches a url against itself", () => {
    expect(sameLinkTarget("https://dr.dk/x", "https://dr.dk/x")).toBe(true);
  });

  it("sees through the HTML escaping of an href", () => {
    expect(
      sameLinkTarget("https://dr.dk/x?a=1&amp;b=2", "https://dr.dk/x?a=1&b=2"),
    ).toBe(true);
  });

  it("sees through the percent-encoding the renderer applies", () => {
    expect(sameLinkTarget("https://dr.dk/%C3%A6bler", "https://dr.dk/æbler")).toBe(true);
  });

  it("treats a bare host and its root path as one target", () => {
    expect(sameLinkTarget("https://dr.dk", "https://dr.dk/")).toBe(true);
  });

  it("says no to a different link — the dismissal names ONE url", () => {
    expect(sameLinkTarget("https://dr.dk/x", "https://dr.dk/y")).toBe(false);
  });

  it("says no when either side is absent, so nothing suppresses by default", () => {
    expect(sameLinkTarget(null, "https://dr.dk/x")).toBe(false);
    expect(sameLinkTarget("https://dr.dk/x", undefined)).toBe(false);
    expect(sameLinkTarget(null, null)).toBe(false);
  });

  it("still compares something the URL parser refuses", () => {
    expect(sameLinkTarget("ikke en url", "ikke en url")).toBe(true);
    expect(sameLinkTarget("ikke en url", "heller ikke")).toBe(false);
  });
});
