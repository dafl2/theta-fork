import { describe, expect, it } from "vitest";
import { parseFeed } from "../../../src/experiments/news/feed.ts";
import { NEWS_SOURCES } from "../../../src/experiments/news/sources.ts";

/**
 * THE FEED PARSER, against the shapes the seven real feeds actually have.
 *
 * Every fixture below is trimmed from a live response captured on 2026-09-02,
 * not invented — which matters, because every case this file pins is one the
 * feeds do and a hand-written fixture would not have thought of: DR ships no
 * description and no image at all, Politiken writes numeric character
 * references into its titles, Ekstra Bladet's thumbnail URL is a template with
 * a `{representation}` placeholder in it, and B.T. hides its image in an
 * `<enclosure>`.
 *
 * All of them fail SILENTLY in production. A mangled headline, a broken image
 * and a duplicated row are not exceptions — they are just a worse feed that
 * nobody gets an alert about, which is why they are asserted here rather than
 * left to the ingest to discover.
 */

describe("parseFeed", () => {
  it("reads an RSS item that carries only the minimum — DR", () => {
    const [item] = parseFeed(`<?xml version="1.0" encoding="utf-8"?>
      <rss version="2.0"><channel>
        <item>
          <title><![CDATA[Italiensk salami tilbagekaldes]]></title>
          <link>https://www.dr.dk/nyheder/seneste/italiensk-salami</link>
          <guid isPermaLink="false">urn:dr:umbraco:article:07ed4826</guid>
          <pubDate>Wed, 02 Sep 2026 12:38:31 GMT</pubDate>
        </item>
      </channel></rss>`);

    expect(item).toMatchObject({
      guid: "urn:dr:umbraco:article:07ed4826",
      url: "https://www.dr.dk/nyheder/seneste/italiensk-salami",
      title: "Italiensk salami tilbagekaldes",
      // Both null is DR's normal case for EVERY article, and the reason the
      // ingest fetches the article page at all.
      summary: null,
      imageUrl: null,
    });
    expect(item?.publishedAt?.toISOString()).toBe("2026-09-02T12:38:31.000Z");
  });

  it("decodes the numeric character references Politiken writes into titles", () => {
    const [item] = parseFeed(`<rss><channel>
        <item>
          <title>Ekspert: P&#229; russisk stats-tv er vi &#187;udpeget&#171;</title>
          <link>https://politiken.dk/art10967013</link>
        </item>
      </channel></rss>`);

    // Not "P&#229;". The parser needs `htmlEntities: true` for this; the five
    // XML entities it handles by default do not cover æ, ø, å or » «.
    expect(item?.title).toBe("Ekspert: På russisk stats-tv er vi »udpeget«");
  });

  it("refuses a templated image URL rather than storing a broken one", () => {
    const [item] = parseFeed(`<rss><channel>
        <item>
          <title>Midt i Venstre-krig</title>
          <link>https://ekstrabladet.dk/nyheder/11276239</link>
          <media:thumbnail url="https://img-cdn-p.ekstrabladet.dk/p-image/x/{representation}/"></media:thumbnail>
        </item>
      </channel></rss>`);

    /**
     * NULL, NOT THE TEMPLATE. This is the case that argues for the whole
     * check: a stored `{representation}` renders as a broken image on every
     * card from that outlet, AND suppresses the OpenGraph fetch that would
     * have found a real one — because the field looks filled.
     */
    expect(item?.imageUrl).toBeNull();
  });

  it("takes the image out of an enclosure — B.T.", () => {
    const [item] = parseFeed(`<rss><channel>
        <item>
          <title><![CDATA[Borgerpanel vil stoppe eksport af levende grise]]></title>
          <link>https://www.bt.dk/politik/borgerpanel?referrer=RSS</link>
          <description><![CDATA[Formand er skeptisk.]]></description>
          <enclosure length="0" type="image/webp" url="https://akamai.bmcdn.dk/160659690.webp"/>
        </item>
      </channel></rss>`);

    expect(item?.imageUrl).toBe("https://akamai.bmcdn.dk/160659690.webp");
    expect(item?.summary).toBe("Formand er skeptisk.");
  });

  it("strips the HTML some feeds put in a description", () => {
    const [item] = parseFeed(`<rss><channel>
        <item>
          <title>En overskrift</title>
          <link>https://www.information.dk/842273</link>
          <description>&lt;p&gt;Første afsnit.&lt;/p&gt;&lt;p&gt;Andet afsnit.&lt;/p&gt;</description>
        </item>
      </channel></rss>`);

    // Through `excerptFromHtml`, so a block boundary is a word boundary — the
    // deck is rendered as a plain string into a card.
    expect(item?.summary).toBe("Første afsnit. Andet afsnit.");
  });

  it("falls back to the link when a feed gives no guid", () => {
    const [item] = parseFeed(`<rss><channel>
        <item><title>Uden guid</title><link>https://example.dk/a</link></item>
      </channel></rss>`);

    expect(item?.guid).toBe("https://example.dk/a");
  });

  it("reads Atom entries and prefers the alternate link", () => {
    const [item] = parseFeed(`<feed xmlns="http://www.w3.org/2005/Atom">
        <entry>
          <title>En Atom-artikel</title>
          <id>tag:example.dk,2026:1</id>
          <link rel="self" href="https://example.dk/feed/1"/>
          <link rel="alternate" href="https://example.dk/artikel/1"/>
          <published>2026-09-02T10:00:00Z</published>
        </entry>
      </feed>`);

    expect(item).toMatchObject({
      guid: "tag:example.dk,2026:1",
      // `rel="self"` is the FEED, not the article. Taking the first link would
      // share a link to the XML document into somebody's group.
      url: "https://example.dk/artikel/1",
    });
  });

  it("answers null for a date it cannot read, and leaves the fallback to ingest", () => {
    const [item] = parseFeed(`<rss><channel>
        <item><title>T</title><link>https://example.dk/a</link><pubDate>i går</pubDate></item>
      </channel></rss>`);

    expect(item?.publishedAt).toBeNull();
  });

  /** OSO-1076. Both shapes are from the live feeds, 2026-10-20. */
  it("reads TV 2's two-digit year as 2026, and KNR's Danish dates", () => {
    const [tv2, knr, maj] = parseFeed(`<rss><channel>
        <item><title>TV 2</title><link>https://www.tv2fyn.dk/a</link><pubDate>Tue, 20 Oct 26 13:54:00 +0200</pubDate></item>
        <item><title>KNR</title><link>https://knr.gl/da/a</link><pubDate>tir, 20 okt 2026 10:46:51 -0100</pubDate></item>
        <item><title>KNR</title><link>https://knr.gl/da/b</link><pubDate>søn, 03 maj 2026 08:00:00 -0100</pubDate></item>
      </channel></rss>`);

    expect(tv2?.publishedAt?.toISOString()).toBe("2026-10-20T11:54:00.000Z");
    expect(knr?.publishedAt?.toISOString()).toBe("2026-10-20T11:46:51.000Z");
    expect(maj?.publishedAt?.toISOString()).toBe("2026-05-03T09:00:00.000Z");
  });

  it("drops an item with no title or no link rather than storing half of one", () => {
    const items = parseFeed(`<rss><channel>
        <item><title>Uden link</title></item>
        <item><link>https://example.dk/uden-titel</link></item>
        <item><title>Hel</title><link>https://example.dk/hel</link></item>
      </channel></rss>`);

    expect(items).toHaveLength(1);
    expect(items[0]?.title).toBe("Hel");
  });

  it("collapses a hard newline inside a headline", () => {
    const [item] = parseFeed(`<rss><channel>
        <item><title>Midt i Venstre-krig:
Troels Lund holdt tale</title><link>https://example.dk/a</link></item>
      </channel></rss>`);

    expect(item?.title).toBe("Midt i Venstre-krig: Troels Lund holdt tale");
  });

  it("resolves a relative link against the feed, and drops one that is not http(s)", () => {
    const items = parseFeed(
      `<rss><channel>
        <item><title>Relativ</title><link>/nyheder/relativ</link></item>
        <item><title>Farlig</title><link>javascript:alert(1)</link></item>
        <item><title>Ingen base</title><link>nyheder/uden</link><guid>g3</guid></item>
      </channel></rss>`,
      "https://www.example.dk/rss/forside",
    );
    expect(items.map((i) => i.url)).toEqual([
      "https://www.example.dk/nyheder/relativ",
      "https://www.example.dk/rss/nyheder/uden",
    ]);

    // Without a base, a relative link has nothing to resolve against.
    expect(parseFeed(`<rss><channel><item><title>T</title><link>/x</link></item></channel></rss>`)).toEqual([]);
  });

  it("answers an empty array for something that is not a feed", () => {
    /**
     * The failure mode `sources.ts` was written against: three of the URLs
     * tried while choosing the sources answered 200 with an HTML page. Ingest
     * turns this empty array into a reported error, because a feed that parses
     * to nothing is a feed that has moved — not an empty news day.
     */
    expect(parseFeed("<!DOCTYPE html><html><body>Not found</body></html>")).toEqual([]);
    expect(parseFeed("")).toEqual([]);
    expect(parseFeed("<rss><channel></channel></rss>")).toEqual([]);
  });
});

describe("NEWS_SOURCES", () => {
  it("has unique ids and https feed urls", () => {
    const ids = NEWS_SOURCES.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);

    for (const source of NEWS_SOURCES) {
      // A source id is stored in `news_items.source_id` and held in readers'
      // browsers as their picker selection; it is not a display string.
      expect(source.id).toMatch(/^[a-z0-9-]+$/);
      expect(source.name.trim()).not.toBe("");
      expect(source.feedUrls.length).toBeGreaterThan(0);
      for (const url of source.feedUrls) {
        expect(new URL(url).protocol).toBe("https:");
      }
    }
  });
});
