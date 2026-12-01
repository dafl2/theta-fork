import { lookup } from "node:dns/promises";

/**
 * FETCHING SOMEBODY ELSE'S PAGE — the SSRF surface, in one file
 *
 * This is the one place in the service that makes an outbound HTTP request to
 * an address a USER chose. That is the definition of an SSRF surface, so the
 * rules are collected here rather than spread across the route:
 *
 *   1. http/https only — no `file:`, no `gopher:`, no `data:`.
 *   2. The host must not be a private, loopback, link-local or reserved
 *      address, checked BOTH as a literal and as what DNS actually resolves to.
 *   3. Every redirect hop is re-checked against 1 and 2. A public URL is free
 *      to redirect at `169.254.169.254`, and an automatic follow would go.
 *   4. Bounded: a timeout, a redirect cap, and a read cap.
 *
 * WHAT MOVED, AND WHY IT GOT STRICTER. This logic used to live in
 * `next-app/app/api/og/route.ts`. It moved because Expo has no Next.js route to
 * call, which is the reason spec §2.9 gave for putting it in the API. Rule 2's
 * DNS half is NEW: the old check only inspected the hostname STRING, so a name
 * like `evil.example` pointing at `127.0.0.1` passed it — the ordinary way this
 * class of guard is defeated.
 *
 * `isAllowedUrl` IS EXPORTED, because `image-proxy.ts` fetches a second kind of
 * user-chosen address — the `og:image` this file just read out of somebody's
 * page — and a second copy of rules 1-3 is how the two drift apart. It is the
 * only thing exported from here that is not a preview.
 */

export interface ExternalPreview {
  title: string | null;
  description: string | null;
  imageUrl: string | null;
  siteName: string | null;
}

const TIMEOUT_MS = 5_000;
const MAX_REDIRECTS = 5;
/** Enough for any real `<head>`; a page that hides its metadata past this is
 *  hiding it from every other unfurler too. */
const MAX_BYTES = 96 * 1024;

/**
 * HOW THIS SERVICE IDENTIFIES ITSELF TO SOMEBODY ELSE'S SERVER.
 *
 * One string for every outbound crawl — the unfurler and the news ingest both
 * — so an operator who wants to block us, rate-limit us or ask us to stop has
 * one name to match and one address to write to. A crawler that will not say
 * who it is has no answer to give when somebody objects.
 */
export const CRAWLER_USER_AGENT = "ThetaBot/1.0 (+https://theta.dk; link preview)";

/** Literal addresses we refuse before spending a DNS lookup on them. */
function isBlockedLiteral(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (h === "localhost" || h.endsWith(".localhost")) return true;
  // IPv6 in any form: bracketed, or bare with colons.
  if (h.startsWith("[") || h.includes(":")) return true;
  return false;
}

/** Is a resolved address one we must not talk to? */
export function isPrivateAddress(ip: string, family: number): boolean {
  if (family === 6) {
    const v = ip.toLowerCase();
    if (v === "::1" || v === "::") return true;
    // Unique-local (fc00::/7) and link-local (fe80::/10).
    if (v.startsWith("fc") || v.startsWith("fd")) return true;
    if (v.startsWith("fe8") || v.startsWith("fe9") || v.startsWith("fea") || v.startsWith("feb")) {
      return true;
    }
    // IPv4-mapped (::ffff:127.0.0.1) — check the embedded v4.
    const mapped = v.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateAddress(mapped[1]!, 4);
    return false;
  }

  const p = ip.split(".").map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = p as [number, number, number, number];
  if (a === 0) return true; //            0.0.0.0/8
  if (a === 10) return true; //           private
  if (a === 127) return true; //          loopback
  if (a === 169 && b === 254) return true; // link-local, incl. cloud metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // private
  if (a === 192 && b === 168) return true; //         private
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a === 192 && b === 0) return true; //  192.0.0.0/24 + 192.0.2.0/24
  if (a >= 224) return true; //             multicast + reserved + broadcast
  return false;
}

/**
 * May we fetch this URL? Resolves DNS, so it is the check that catches a
 * public-looking name pointing somewhere internal.
 *
 * NOTE THE RESIDUAL RACE, because it should be written down rather than
 * discovered: the name is resolved here and resolved again by `fetch`, so a
 * record that changes between the two could still slip through (classic DNS
 * rebinding). Closing it properly means connecting to the address we validated,
 * which needs a custom agent. At this scale the check below is the 95% fix and
 * the remaining 5% is recorded, not ignored.
 */
export async function isAllowedUrl(raw: string): Promise<URL | null> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (isBlockedLiteral(url.hostname)) return null;

  try {
    const addrs = await lookup(url.hostname, { all: true });
    if (addrs.length === 0) return null;
    // EVERY address, not just the first: a name with one public and one private
    // record must be refused, or which one we get is luck.
    if (addrs.some((a) => isPrivateAddress(a.address, a.family))) return null;
  } catch {
    return null;
  }
  return url;
}

/**
 * NAMED REFERENCES, NOT ONLY NUMERIC ONES — OSO-1575.
 *
 * This used to decode numeric references (publishers write `&#248;` for ø,
 * and every æ, ø and å is a candidate in this language; the same gap is why
 * `feed.ts` sets `htmlEntities`) and only a handful of named ones. socii.dk
 * writes them NAMED: `N&aelig;sten`, `&aring;bner`, `We&rsquo;re`, and those
 * reached the card raw.
 *
 * Latin-1 in full (U+00A0..U+00FF, which is every æøåÆØÅ and the rest of
 * Western Europe's letters) plus the typographic quotes, dashes and the like a
 * headline carries. Still not the full HTML table: those 2,000-odd names are
 * a dependency's worth of data for `<meta>` values where anything beyond this
 * is vanishingly rare. An unknown name is left alone rather than mangled.
 * Names are case-sensitive, as in HTML: `&aelig;` is æ, `&AElig;` is Æ.
 *
 * ONE PASS, which is what makes `&amp;#248;` come out as the literal text
 * `&#248;` its author meant. The old chain of `.replace` calls did `&amp;`
 * first and then the numeric form, so it decoded twice and produced ø.
 */
const LATIN1 = (
  "nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr " +
  "deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest " +
  "Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml " +
  "ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig " +
  "agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml " +
  "eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml"
).split(" ");

const NAMED_ENTITIES: Record<string, string> = {
  ...Object.fromEntries(LATIN1.map((name, i) => [name, String.fromCharCode(0xa0 + i)])),
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  // A plain space, as before: a card has no use for a non-breaking one.
  nbsp: " ",
  ndash: "\u2013",
  mdash: "\u2014",
  lsquo: "\u2018",
  rsquo: "\u2019",
  sbquo: "\u201a",
  ldquo: "\u201c",
  rdquo: "\u201d",
  bdquo: "\u201e",
  lsaquo: "\u2039",
  rsaquo: "\u203a",
  hellip: "\u2026",
  bull: "\u2022",
  euro: "\u20ac",
  trade: "\u2122",
};

/**
 * What a numeric reference to 128-159 means, by HTML's own table: the
 * Windows-1252 character a CMS meant (`&#146;` is ’), where it has one. Not
 * `TextDecoder("windows-1252")`: Node's reads these bytes as Latin-1 controls.
 */
const WINDOWS_1252_C1 =
  "\u20ac\u0081\u201a\u0192\u201e\u2026\u2020\u2021" +
  "\u02c6\u2030\u0160\u2039\u0152\u008d\u017d\u008f" +
  "\u0090\u2018\u2019\u201c\u201d\u2022\u2013\u2014" +
  "\u02dc\u2122\u0161\u203a\u0153\u009d\u017e\u0178";

function decodeEntities(s: string): string {
  return s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|([a-z][a-z0-9]*));/gi, (ref, hex?: string, dec?: string, name?: string) => {
    if (name !== undefined) return Object.hasOwn(NAMED_ENTITIES, name) ? NAMED_ENTITIES[name]! : ref;
    const code = hex !== undefined ? Number.parseInt(hex, 16) : Number(dec);
    // As a browser reads them: 128-159 by the table above, and NUL, a lone
    // surrogate or anything past U+10FFFF (where `fromCodePoint` throws) is U+FFFD.
    if (code >= 0x80 && code <= 0x9f) return WINDOWS_1252_C1[code - 0x80]!;
    if (code === 0 || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return "\ufffd";
    return String.fromCodePoint(code);
  });
}

/**
 * The four fields, out of a page's `<head>`.
 *
 * EXPORTED FOR ITS TESTS, which is a claim worth defending: every failure here
 * is silent. A mangled title renders as mangled text, an undecoded image URL
 * renders as no image at all, and neither produces an error anywhere. The
 * fetch around it needs a network; this does not.
 */
export function extractMeta(html: string, finalUrl: string): ExternalPreview {
  const get = (prop: string): string | null => {
    const re = new RegExp(
      `<meta[^>]+(?:property|name)=["']${prop}["'][^>]*content=["']([^"']*)["']`,
      "i",
    );
    const alt = new RegExp(
      `<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${prop}["']`,
      "i",
    );
    const m = html.match(re) ?? html.match(alt);
    return m?.[1]?.trim() || null;
  };

  const decode = (s: string | null): string | null => (s ? decodeEntities(s) : null);

  const title =
    get("og:title") ??
    get("twitter:title") ??
    html.match(/<title[^>]*>([^<]+)<\/title>/i)?.[1]?.trim() ??
    null;

  /**
   * DECODED LIKE EVERY OTHER FIELD, and it was not — which broke the picture
   * on any card whose image URL carried a query string.
   *
   * `<meta content="…">` is HTML, so an ampersand inside the value is written
   * `&amp;`. B.T.'s og:image is
   * `…/160747819.webp?t[strip]=true&amp;t[quality]=70&amp;accessToken=…`, and
   * used undecoded that address asks the CDN for a parameter literally named
   * `amp;accessToken`. The CDN refuses, the card renders with no image, and
   * nothing anywhere reports a failure — the `<img>` simply does not load.
   *
   * The title, description and site name went through `decode` from the start;
   * the URL did not, because it goes through `new URL()` instead and that looks
   * like enough handling to be doing the job.
   */
  const image = decode(get("og:image") ?? get("twitter:image"));
  let imageUrl: string | null = null;
  if (image) {
    try {
      imageUrl = new URL(image, finalUrl).toString();
    } catch {
      imageUrl = null;
    }
  }

  return {
    title: decode(title),
    description: decode(
      get("og:description") ?? get("twitter:description") ?? get("description"),
    ),
    imageUrl,
    siteName: decode(get("og:site_name")),
  };
}

/**
 * Fetch and parse one external page, or null if we will not or cannot.
 *
 * NULL IS THE ONLY FAILURE. A refused hop, a timeout, a 500 and a page with no
 * metadata all answer the same, because a caller that could tell them apart
 * could use this endpoint to map an internal network one address at a time.
 */
export async function fetchExternalPreview(raw: string): Promise<ExternalPreview | null> {
  const res = await fetchGuarded(raw, {
    accept: "text/html,application/xhtml+xml",
    acceptsType: (type) => type.includes("html"),
  });
  if (!res || res.status < 200 || res.status >= 300) return null;

  const meta = extractMeta(res.body, res.finalUrl);
  return meta.title ? meta : null;
}

/** What a guarded fetch came back with. The body is already read and capped. */
export interface GuardedResponse {
  status: number;
  /** The address the last hop actually answered from — resolve relative URLs
   *  against this, never against the one that was asked for. */
  finalUrl: string;
  headers: Headers;
  /** Empty unless the status is 2xx: nobody reads an error page. */
  body: string;
}

/**
 * FETCH SOMEBODY ELSE'S URL UNDER RULES 1–4 AT THE TOP OF THIS FILE.
 *
 * Extracted from `fetchExternalPreview` when the news ingest needed to fetch
 * RSS: it follows redirects itself so that EVERY hop is re-checked, and a
 * second copy of that loop elsewhere in the service would be a second place
 * for the DNS check to be forgotten. One loop, both callers.
 *
 * WHAT IT DELIBERATELY DOES NOT DECIDE is whether the status is acceptable:
 * `fetchExternalPreview` wants only 2xx; the news poller wants to see a
 * **304** and treat it as good news. Collapsing both into "null unless it's a
 * page" is what made this unusable for a conditional request in the first
 * place. What it does decide is WHETHER TO DOWNLOAD: only a 2xx body is read,
 * and only when `acceptsType` (if given) likes its `Content-Type` — a link to
 * a video must not cost us the video before we find out it is not a page.
 *
 * `null` still means REFUSED OR BROKEN — a blocked address, a DNS failure, a
 * timeout, a redirect loop, a malformed `Location`. The caller cannot tell
 * which, on purpose: a caller that could would be able to map an internal
 * network one address at a time.
 */
export async function fetchGuarded(
  raw: string,
  options: {
    accept: string;
    /** Extra request headers — `If-Modified-Since` is why this exists. */
    headers?: Record<string, string>;
    maxBytes?: number;
    timeoutMs?: number;
    /** Checked against `Content-Type` BEFORE the body is read; false answers
     *  null. Absent, any type is read. */
    acceptsType?: (contentType: string) => boolean;
  },
): Promise<GuardedResponse | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? TIMEOUT_MS);

  try {
    let current = raw;

    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const url = await isAllowedUrl(current);
      if (!url) return null;

      const res = await fetch(url, {
        signal: controller.signal,
        redirect: "manual",
        headers: {
          "User-Agent": CRAWLER_USER_AGENT,
          Accept: options.accept,
          ...options.headers,
        },
      });

      /**
       * 304 IS AN ANSWER, NOT A REDIRECT, even though it is in the 3xx range —
       * it carries no `Location` and means "you already have this". Reading it
       * as a hop is how a conditional request turns into a null.
       */
      if (res.status !== 304 && res.status >= 300 && res.status < 400) {
        const location = res.headers.get("location");
        if (!location) return null;
        try {
          current = new URL(location, url).toString();
        } catch {
          return null;
        }
        continue;
      }

      const answer = { status: res.status, finalUrl: url.toString(), headers: res.headers };
      const ok = res.status >= 200 && res.status < 300;
      const wanted = !options.acceptsType || options.acceptsType(res.headers.get("content-type") ?? "");
      if (!ok || !wanted) {
        // Release the connection without downloading what nobody will read.
        await res.body?.cancel().catch(() => {});
        return ok ? null : { ...answer, body: "" };
      }
      return { ...answer, body: await readCapped(res, options.maxBytes) };
    }

    // Too many hops is a loop, not a page.
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Read at most MAX_BYTES, so a hostile server cannot stream us out of memory. */
async function readCapped(res: Response, maxBytes = MAX_BYTES): Promise<string> {
  const reader = res.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      total += value.length;
      if (total >= maxBytes) {
        await reader.cancel();
        break;
      }
    }
  }
  const bytes = Buffer.concat(chunks.map((c) => Buffer.from(c)));
  return decodeBody(bytes, res.headers.get("content-type"));
}

/**
 * BYTES TO TEXT, IN THE ENCODING THE SERVER ACTUALLY USED.
 *
 * This was a hard-coded `utf-8`, which is right for most of the web and wrong
 * for a surprising amount of Danish media: Politiken's RSS is served as
 * `application/rss+xml;charset=ISO-8859-1`, and decoding that as UTF-8 turns
 * every æ, ø and å in every headline into a replacement character. It is not a
 * crash and not a log line — it is just wrong text, in the one language this
 * product is written in.
 *
 * A BYTE-ORDER MARK FIRST, then three places to look, in this order. The
 * `Content-Type` header wins over the rest because
 * it is what the server is asserting right now. Failing that, an XML document
 * may declare its own encoding in the prolog, which is the only statement a
 * feed served as `text/xml` with no charset makes — and reading it is safe
 * because the prolog is ASCII in every encoding we could be looking at. Last,
 * an HTML page's own `<meta charset>` or `<meta http-equiv="Content-Type">`
 * (OSO-1489): plenty of older Danish sites send `text/html` with no charset
 * and declare windows-1252 only there. Browsers look for it in the first 1024
 * bytes; we look a little further, since the tag is ASCII either way.
 *
 * An unknown or unsupported label falls back to UTF-8 rather than throwing:
 * `fatal: false` means the worst case is the mojibake we had before, on one
 * document, instead of a fetch that fails.
 */
function decodeBody(bytes: Buffer, contentType: string | null): string {
  const fromHeader = contentType?.match(/charset=["']?([\w-]+)/i)?.[1];
  const prolog = bytes.subarray(0, 128).toString("ascii");
  const fromProlog = prolog.match(/<\?xml[^>]*encoding=["']([\w-]+)["']/i)?.[1];
  const head = bytes.subarray(0, 4096).toString("latin1");
  const meta = head.match(/<meta\b[^>]*?charset\s*=\s*["']?\s*([\w-]+)/i)?.[1];
  // A meta tag we could read as ASCII is not UTF-16, whatever it says: the
  // HTML spec reads such a label as UTF-8.
  const fromMeta = meta && /^utf-16/i.test(meta) ? "utf-8" : meta;
  // A byte-order mark beats every label, as it does in a browser.
  const fromBom =
    bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf
      ? "utf-8"
      : bytes[0] === 0xff && bytes[1] === 0xfe
        ? "utf-16le"
        : bytes[0] === 0xfe && bytes[1] === 0xff
          ? "utf-16be"
          : undefined;

  for (const label of [fromBom, fromHeader, fromProlog, fromMeta]) {
    if (!label) continue;
    try {
      return new TextDecoder(label, { fatal: false }).decode(bytes);
    } catch {
      // An encoding label Node does not know. Try the next one, then UTF-8.
    }
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
}
