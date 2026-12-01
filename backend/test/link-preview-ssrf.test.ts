import { describe, expect, it } from "vitest";
import { extractMeta, isPrivateAddress } from "../src/modules/link-previews/fetch.ts";

/**
 * The address filter behind `GET /api/v1/link-previews`.
 *
 * This is the check that decides whether the service will make an outbound
 * request to an address a user chose, so it is tested as a table rather than by
 * exercising the fetch: what matters is that no reserved range is missing, and
 * a list is the only way to see that at a glance.
 */
describe("isPrivateAddress", () => {
  const blocked: Array<[string, number, string]> = [
    ["127.0.0.1", 4, "loopback"],
    ["127.1.2.3", 4, "the rest of 127/8, which people forget"],
    ["0.0.0.0", 4, "unspecified"],
    ["10.1.2.3", 4, "private"],
    ["172.16.0.1", 4, "private, bottom of the range"],
    ["172.31.255.255", 4, "private, top of the range"],
    ["192.168.1.1", 4, "private"],
    ["169.254.169.254", 4, "cloud metadata — the one that matters most"],
    ["100.64.0.1", 4, "CGNAT"],
    ["224.0.0.1", 4, "multicast"],
    ["255.255.255.255", 4, "broadcast"],
    ["::1", 6, "IPv6 loopback"],
    ["fd00::1", 6, "IPv6 unique-local"],
    ["fe80::1", 6, "IPv6 link-local"],
    ["::ffff:127.0.0.1", 6, "IPv4-mapped loopback, the sneaky one"],
  ];

  for (const [ip, family, why] of blocked) {
    it(`blocks ${ip} (${why})`, () => {
      expect(isPrivateAddress(ip, family)).toBe(true);
    });
  }

  const allowed: Array<[string, number]> = [
    ["93.184.216.34", 4],
    ["8.8.8.8", 4],
    ["172.15.0.1", 4], // just outside 172.16/12
    ["172.32.0.1", 4], // just outside the other end
    ["2606:2800:220:1:248:1893:25c8:1946", 6],
  ];

  for (const [ip, family] of allowed) {
    it(`allows the public address ${ip}`, () => {
      expect(isPrivateAddress(ip, family)).toBe(false);
    });
  }

  it("rejects a malformed v4 address rather than letting it through", () => {
    // Fail closed: an address we cannot parse is one we cannot vouch for.
    expect(isPrivateAddress("999.1.1.1", 4)).toBe(true);
    expect(isPrivateAddress("nonsense", 4)).toBe(true);
    expect(isPrivateAddress("1.2.3", 4)).toBe(true);
  });
});

/**
 * READING SOMEBODY ELSE'S `<head>` — the half of the unfurler that is not
 * about SSRF, and where every mistake is silent.
 */
describe("extractMeta", () => {
  it("decodes HTML entities in the image URL, not just in the text", () => {
    /**
     * THE BUG, from B.T. on 2026-09-03. `<meta content="…">` is HTML, so an
     * ampersand inside the value is written `&amp;` — and an image URL with a
     * query string is mostly ampersands. Stored undecoded, that address asks
     * the CDN for a parameter literally named `amp;accessToken`; the CDN
     * refuses and the card renders with no picture. Nothing reports it: the
     * `<img>` simply does not load.
     *
     * The title and description were decoded from the first version. The URL
     * was not, because it goes through `new URL()` instead and that looks like
     * enough handling to be doing the job.
     */
    const meta = extractMeta(
      `<html><head>
         <meta property="og:title" content="Tysk politi melder om fors&#248;g">
         <meta property="og:image" content="https://cdn.example.dk/a.webp?w=1440&amp;quality=70&amp;token=abc">
       </head></html>`,
      "https://www.bt.dk/udland/en-artikel",
    );

    expect(meta.imageUrl).toBe("https://cdn.example.dk/a.webp?w=1440&quality=70&token=abc");
    expect(meta.imageUrl).not.toContain("&amp;");
    expect(meta.title).toBe("Tysk politi melder om forsøg");
  });

  it("decodes named entities, case and all, in one pass (OSO-1575)", () => {
    // socii.dk's tags, verbatim: named references, which reached the card raw.
    const meta = extractMeta(
      `<meta property="og:site_name" content="socii.dk - Sociale medier (n&aelig;sten) &AElig;&Oslash;&Aring;">
       <meta property="og:title" content="We&rsquo;re launching &ldquo;it&rdquo; &ndash; &hellip;">
       <meta property="og:description" content="Nu &aring;bner p&aring; &oslash;en&nbsp;&#248; &#xe6; &amp;#248; &unknown; &#99999999;">`,
      "https://socii.dk/posts/99808",
    );
    expect(meta.siteName).toBe("socii.dk - Sociale medier (næsten) ÆØÅ");
    expect(meta.title).toBe("We\u2019re launching \u201cit\u201d \u2013 \u2026");
    // `&amp;#248;` is the literal text `&#248;`, decoded once, not twice into ø.
    expect(meta.description).toBe("Nu åbner på øen ø æ &#248; &unknown; \ufffd");
  });

  it("reads numeric references as a browser does: 128-159 as Windows-1252, never a lone surrogate", () => {
    const meta = extractMeta(
      `<meta property="og:title" content="We&#146;re &#150; &#128;5 &#x93;ja&#x94; &#xD800; &#57343; &#0;">`,
      "https://a.dk/x",
    );
    expect(meta.title).toBe("We\u2019re \u2013 \u20ac5 \u201cja\u201d \ufffd \ufffd \ufffd");
  });

  it("resolves a relative image against the address that answered", () => {
    // The FINAL url, not the one asked for: a publisher that redirects
    // http→https→www would otherwise have its images resolved against a host
    // that no longer serves them.
    const meta = extractMeta(
      `<meta property="og:title" content="T"><meta property="og:image" content="/billeder/a.jpg">`,
      "https://www.dr.dk/nyheder/en-artikel",
    );
    expect(meta.imageUrl).toBe("https://www.dr.dk/billeder/a.jpg");
  });

  it("answers null for a page that names no image", () => {
    const meta = extractMeta(`<meta property="og:title" content="Kun en titel">`, "https://a.dk/x");
    expect(meta.imageUrl).toBeNull();
    expect(meta.title).toBe("Kun en titel");
  });
});
