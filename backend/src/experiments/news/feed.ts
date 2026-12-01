import { XMLParser } from "fast-xml-parser";
import { excerptFromHtml } from "../../modules/content/excerpt.ts";

/**
 * RSS AND ATOM, PARSED INTO THE FOUR FIELDS A NEWS CARD NEEDS.
 *
 * A real XML parser and not a regex, which is the usual shortcut here. Between
 * the seven feeds this service polls there are CDATA sections, ISO-8859-1
 * bodies, namespaced elements (`media:thumbnail`, `dc:creator`,
 * `content:encoded`), `<guid>` written both as a bare string and as an element
 * with attributes, and at least one title containing a raw newline. Every one
 * of those is a case a regex gets subtly wrong and nothing reports.
 *
 * WHAT IT DOES NOT DO: it never fetches. This file turns a string into rows and
 * is therefore trivially testable against a captured feed, which is how the
 * shapes below were established rather than assumed.
 */

export interface ParsedFeedItem {
  guid: string;
  url: string;
  title: string;
  summary: string | null;
  imageUrl: string | null;
  publishedAt: Date | null;
}

/**
 * `ignoreAttributes: false` because half the fields we want ARE attributes —
 * `<enclosure url=…>`, `<media:thumbnail url=…>`, Atom's `<link href=…>`.
 *
 * `parseTagValue: false` keeps every leaf a string. Without it the parser
 * helpfully turns a numeric-looking guid into a JavaScript number, and
 * `guid.toString()` then differs from what the same feed produced last hour —
 * which would defeat the unique index that makes ingest idempotent.
 *
 * `htmlEntities: true` IS LOAD-BEARING FOR DANISH. Politiken and Altinget
 * write numeric character references into their titles — the raw bytes are
 * literally `P&#229; russisk stats-tv` — and the parser's default handles only
 * the five XML entities, so every æ, ø and å in those two feeds arrived as a
 * visible `&#229;`. With this on they decode, along with `&#187;`/`&#171;`,
 * which Danish quotation marks are made of.
 */
const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  parseTagValue: false,
  parseAttributeValue: false,
  htmlEntities: true,
  trimValues: true,
});

/** One element's text, whether the parser gave a string or an object. */
function text(node: unknown): string | null {
  if (typeof node === "string") return node.trim() || null;
  if (Array.isArray(node)) return text(node[0]);
  if (node && typeof node === "object") {
    const inner = (node as Record<string, unknown>)["#text"];
    if (typeof inner === "string") return inner.trim() || null;
  }
  return null;
}

function attr(node: unknown, name: string): string | null {
  if (Array.isArray(node)) {
    for (const one of node) {
      const found = attr(one, name);
      if (found) return found;
    }
    return null;
  }
  if (node && typeof node === "object") {
    const value = (node as Record<string, unknown>)[`@_${name}`];
    if (typeof value === "string") return value.trim() || null;
  }
  return null;
}

function asArray(node: unknown): unknown[] {
  if (node == null) return [];
  return Array.isArray(node) ? node : [node];
}

/**
 * A usable absolute http(s) image address, or null.
 *
 * THE BRACE CHECK IS NOT PARANOIA. Ekstra Bladet's `<media:thumbnail>` is
 * `https://img-cdn-p.ekstrabladet.dk/…/{representation}/` — a TEMPLATE, with
 * the size still to be substituted by whoever knows the sizes. Stored as-is it
 * is a broken image on every card from that outlet, and the OpenGraph fetch
 * that would have found a real one never runs because the field looks filled.
 */
function usableImage(raw: string | null): string | null {
  if (!raw) return null;
  if (raw.includes("{") || raw.includes("}")) return null;
  return absoluteHttp(raw);
}

/**
 * `raw` as an absolute http(s) URL — resolved against `base` when there is
 * one — or null. The card's link and the share both put this address in front
 * of a reader, so a `javascript:` or a path relative to nothing never gets
 * that far.
 */
function absoluteHttp(raw: string | null, base?: string): string | null {
  if (!raw) return null;
  try {
    const url = new URL(raw, base);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.toString();
  } catch {
    return null;
  }
}

/** An image named anywhere in an item, in descending order of how likely it is
 *  to be the article's own picture rather than a byline portrait or a logo. */
function itemImage(item: Record<string, unknown>): string | null {
  for (const node of asArray(item["enclosure"])) {
    const type = attr(node, "type") ?? "";
    if (type.startsWith("image/") || type === "") {
      const found = usableImage(attr(node, "url"));
      if (found) return found;
    }
  }
  for (const key of ["media:content", "media:thumbnail"]) {
    const found = usableImage(attr(item[key], "url"));
    if (found) return found;
  }
  return null;
}

/**
 * A date the publisher stated, or null.
 *
 * Null rather than "now" ON PURPOSE, even though the column is NOT NULL: the
 * fallback belongs to the INGEST, which knows the difference between "this
 * feed dates nothing" and "this one item is malformed". Deciding it here would
 * hand every parse failure a fresh timestamp and float broken items to the top
 * of the feed forever.
 */
function parseDate(raw: string | null): Date | null {
  if (!raw) return null;
  /**
   * KNR WRITES ITS DATES IN DANISH — `tir, 20 okt 2026 10:46:51 -0100` — which
   * `new Date` refuses. Ten of the twelve month abbreviations are English
   * already; dropping the weekday and translating `maj` and `okt` is all it
   * takes. (TV 2's two-digit year, `20 Oct 26`, needs nothing: `new Date`
   * reads it as 2026, and feed.test.ts holds it to that.)
   */
  const at = new Date(raw);
  if (!Number.isNaN(at.getTime())) return at;
  const danish = new Date(
    raw.replace(/^[^,\d]*,\s*/, "").replace(/\bmaj\b/i, "May").replace(/\bokt\b/i, "Oct"),
  );
  return Number.isNaN(danish.getTime()) ? null : danish;
}

/** Atom's `<link>`: prefer `rel="alternate"`, which is the human page. */
function atomLink(entry: Record<string, unknown>): string | null {
  const links = asArray(entry["link"]);
  const alternate = links.find((l) => (attr(l, "rel") ?? "alternate") === "alternate");
  return attr(alternate ?? links[0], "href") ?? text(entry["link"]);
}

/**
 * Parse one feed document into items, newest-first order NOT guaranteed — the
 * caller sorts by `publishedAt`, because feeds disagree about their own order.
 *
 * A document we cannot parse yields an EMPTY ARRAY rather than throwing. The
 * caller is an hourly job iterating seven sources, and one outlet serving an
 * error page must not end the tick for the other six.
 *
 * `feedUrl` is where the document came from: an item's link is resolved
 * against it, and an item whose link is not then an absolute http(s) URL is
 * dropped.
 */
export function parseFeed(xml: string, feedUrl?: string): ParsedFeedItem[] {
  let doc: Record<string, unknown>;
  try {
    doc = parser.parse(xml) as Record<string, unknown>;
  } catch {
    return [];
  }

  const rss = (doc["rss"] as Record<string, unknown> | undefined)?.["channel"] as
    | Record<string, unknown>
    | undefined;
  const atom = doc["feed"] as Record<string, unknown> | undefined;

  const nodes = rss ? asArray(rss["item"]) : asArray(atom?.["entry"]);
  const items: ParsedFeedItem[] = [];

  for (const node of nodes) {
    if (!node || typeof node !== "object") continue;
    const item = node as Record<string, unknown>;

    const url = absoluteHttp(rss ? text(item["link"]) : atomLink(item), feedUrl);
    const title = text(item["title"]);
    if (!url || !title) continue;

    /**
     * GUID FIRST, URL AS THE FALLBACK. `<guid>` is the publisher's promise
     * that this identifies the article across polls; the link is not — JP and
     * B.T. both append tracking parameters, and a link-keyed table would grow
     * a second row for the same story whenever they changed one.
     */
    const guid = text(item["guid"]) ?? text(item["id"]) ?? url;

    /**
     * The deck, as PLAIN TEXT. Several feeds put HTML in `<description>`
     * (Information's is a full paragraph with anchors), and this is rendered
     * into a card as a string. `excerptFromHtml` is the one place in this
     * service that strips tags and decodes entities, and it caps at 300 —
     * which is longer than any card shows and shorter than an article.
     */
    const rawSummary =
      text(item["description"]) ?? text(item["summary"]) ?? text(item["content"]);

    items.push({
      guid,
      url,
      // A headline may contain a hard newline (Ekstra Bladet's do); it is one
      // line everywhere it is rendered.
      title: title.replace(/\s+/g, " ").trim(),
      summary: rawSummary ? excerptFromHtml(rawSummary) : null,
      imageUrl: itemImage(item),
      publishedAt: parseDate(
        text(item["pubDate"]) ??
          text(item["published"]) ??
          text(item["updated"]) ??
          text(item["dc:date"]),
      ),
    });
  }

  return items;
}
