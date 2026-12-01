import { ANONYMOUS, withData } from "../../data/context.ts";
import { newsRepo } from "../../data/index.ts";
import { fetchExternalPreview, fetchGuarded } from "../../modules/link-previews/fetch.ts";
import { reportError } from "../../sentry.ts";
import { parseFeed, type ParsedFeedItem } from "./feed.ts";
import { NEWS_SOURCES, type NewsSource } from "./sources.ts";

/**
 * THE HOURLY NEWS POLL — `theta.news-ingest`
 *
 * For each feed in `sources.ts`: one conditional GET, parse whatever came
 * back, insert what we have not seen, and fetch the article page only for the
 * rows that were genuinely new.
 *
 * ---------------------------------------------------------------------------
 * HOW THIS BEHAVES TOWARDS THE PUBLISHERS, since that is the part a person on
 * the other end would care about:
 *
 *   - ONE request per feed per hour, conditional on `If-Modified-Since`. The
 *     instant we send is the newest article we already hold, which is a true
 *     statement about our own state rather than bookkeeping that can drift
 *     from it.
 *
 *     MEASURED, 2026-09-02: none of the seven currently answers 304 — all of
 *     them serve the full document regardless. So the header buys nothing
 *     today, and it is sent anyway because it costs one line, it is what a
 *     well-behaved poller says, and any of them may start honouring it. What
 *     actually keeps the repeated work down is the unique index: a second tick
 *     over an unchanged feed inserts nothing and therefore crawls nothing.
 *   - The article page is fetched ONCE, ever, for an article — on the tick it
 *     first appears — and never again. Nothing re-crawls.
 *   - Serially, with a pause between fetches, so a tick is a trickle rather
 *     than fifty simultaneous connections at one newspaper.
 *   - Under a User-Agent that names the product and carries a contact address
 *     (`CRAWLER_USER_AGENT`), so anybody who wants us to stop can say so.
 *
 * WHAT IT DOES NOT DO IS RETIRE A SOURCE. The old fediverse poller dropped an
 * account after ten consecutive failures; the equivalent here would be code
 * quietly deciding to stop polling a newspaper a person chose, and the only
 * evidence would be an absence. A failing feed is tried again next hour, and
 * reports to Sentry once per tick from its third failed tick in a row (see
 * `REPORT_AFTER_FAILED_TICKS`); `sources.ts` is the control.
 *
 * ---------------------------------------------------------------------------
 * WHY NO WINDOW APPEARS HERE (48 hours, 7 days, 30 days for police).
 * Eligibility — the window a card may be shown from — is applied at the route
 * (`GET /news`), at read time. Ingest keeps what it is given, and looks back
 * over nothing: a police case is bumped by its own key however old it is, and
 * nothing prunes `news_items`.
 * The two clocks are deliberately not the same one: dropping rows at ingest
 * would mean the four-week evaluation could not tell "we showed nobody
 * anything" from "nobody shared what we showed".
 */

/** Between two outbound fetches. Slow enough to be a trickle, fast enough that
 *  a first tick over the forty-odd feeds still finishes in a few minutes. */
const FETCH_GAP_MS = 750;

/** A front-page RSS document. Roomier than a `<head>`: these run to a few
 *  hundred KB with twenty items and full descriptions. */
const FEED_MAX_BYTES = 2 * 1024 * 1024;

/** Feeds can be slower than a page; a tick is not waiting on anybody. */
const FEED_TIMEOUT_MS = 15_000;

/**
 * A FEED GOES TO SENTRY ON ITS THIRD FAILED TICK IN A ROW, and on every tick
 * after that until it reads again (OSO-1225). A publisher's feed is
 * unreachable for an hour now and then and heals by the next tick:
 * information.dk did it three times in October, each a single tick, each a
 * Sentry issue for nobody to act on. The earlier failures are logged, so Loki
 * still has them.
 *
 * The count lives in the worker's memory, which is the trade for no table: a
 * restart starts it over, and it assumes the one worker prod runs (a second
 * would keep a count of its own and report later).
 */
const REPORT_AFTER_FAILED_TICKS = 3;
const failedTicks = new Map<string, number>();

const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

export interface NewsIngestResult {
  sources: number;
  unchanged: number;
  /** FEEDS that could not be read. An article page that could not be is
   *  `enrichFailed`: its row is stored, only its picture or deck is missing. */
  failed: number;
  inserted: number;
  enriched: number;
  enrichFailed: number;
}

export async function runNewsIngestJob(): Promise<NewsIngestResult> {
  const result: NewsIngestResult = {
    sources: NEWS_SOURCES.length,
    unchanged: 0,
    failed: 0,
    inserted: 0,
    enriched: 0,
    enrichFailed: 0,
  };

  // `unchanged` and `failed` count FEEDS; a source with three feeds can
  // contribute to both on one tick.
  for (const source of NEWS_SOURCES) {
    for (const feedUrl of source.feedUrls) {
      try {
        const outcome = await ingestFeed(source, feedUrl);
        failedTicks.delete(feedUrl);
        if (outcome === "unchanged") result.unchanged += 1;
        else {
          result.inserted += outcome.inserted;
          result.enriched += outcome.enriched;
          result.enrichFailed += outcome.enrichFailed;
        }
      } catch (err) {
        /**
         * ONE BROKEN FEED MUST NOT END THE TICK FOR THE OTHERS. Reported and
         * counted rather than rethrown: a throw from here would go to pg-boss,
         * which would retry the WHOLE sweep — re-polling every healthy feed to
         * get at the one that failed. Every message below names the feed URL.
         */
        result.failed += 1;
        const streak = (failedTicks.get(feedUrl) ?? 0) + 1;
        failedTicks.set(feedUrl, streak);
        if (streak >= REPORT_AFTER_FAILED_TICKS) {
          reportError(err, { where: `news-ingest:${source.id}` });
        } else {
          console.warn(`[theta-news] ${feedUrl} failed (tick ${streak} in a row):`, err);
        }
      }
      await sleep(FETCH_GAP_MS);
    }
  }

  return result;
}

async function ingestFeed(
  source: NewsSource,
  feedUrl: string,
): Promise<"unchanged" | { inserted: number; enriched: number; enrichFailed: number }> {
  /**
   * `If-Modified-Since` ONLY FOR A ONE-FEED SOURCE. The instant is the newest
   * article held for the SOURCE, and with several feeds it may have come from
   * a different one: a feed that honoured the header would answer 304 to a
   * date it never published, and its articles would never be read.
   */
  const since =
    source.feedUrls.length === 1
      ? await withData(ANONYMOUS, (ctx) => newsRepo.newestPublishedAt(ctx, source.id))
      : null;

  const res = await fetchGuarded(feedUrl, {
    accept: "application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.8",
    headers: since ? { "If-Modified-Since": since.toUTCString() } : {},
    maxBytes: FEED_MAX_BYTES,
    timeoutMs: FEED_TIMEOUT_MS,
  });

  if (!res) throw new Error(`news feed unreachable: ${feedUrl}`);
  if (res.status === 304) return "unchanged";
  if (res.status < 200 || res.status >= 300) {
    throw new Error(`news feed answered ${res.status}: ${feedUrl}`);
  }

  const items = parseFeed(res.body, res.finalUrl);
  if (items.length === 0) {
    /**
     * A 200 WITH NOTHING IN IT IS A FAILURE, not an empty news day. It is what
     * a feed that has moved answers — an HTML "page not found" served at 200,
     * which is how three of the URLs tried while writing `sources.ts`
     * behaved. Silence is the failure mode this whole job is prone to, so it
     * gets said out loud.
     */
    throw new Error(`news feed parsed to nothing: ${feedUrl}`);
  }

  const now = new Date();
  const police = source.kind === "police";
  /**
   * A POLICE MESSAGE WITH NO READABLE DATE IS SKIPPED. `toRow` would date it
   * "now", and for a case "now" is always newer than the stored row, so the
   * case would rise as "Opdateret" on every run while it stays in the feed.
   */
  let rows = items
    .filter((item) => !police || item.publishedAt)
    .map((item) => toRow(source, item, now));
  // Every message undated is a changed date format, not a quiet day: said out loud, as above.
  if (police && rows.length === 0) throw new Error(`news feed dated nothing: ${feedUrl}`);

  /**
   * EVERY SOURCE KEEPS ITS OWN COPY OF A STORY (OSO-1118). DR's regional feeds
   * carry many of the stories in DR's national `indland` feed, same link and
   * same guid. Each copy is a row of its own (the key is `source_id + guid`),
   * so the story is in the region's local news AND the national news; the
   * clients fold one URL into one card in a list that holds both. Skipping
   * the copy another source already held (`takenUrls`, until OSO-1118) kept
   * the national one only, and DR København went a week without a row of its
   * own on a dev box.
   */
  if (police) rows = collapseCases(rows);

  const fresh = await withData(ANONYMOUS, (ctx) =>
    newsRepo.insertNewsItems(ctx, rows, { bump: police }),
  );

  /**
   * NO ARTICLE FETCH FOR POLICE. The link is a Via Ritzau short-message page
   * whose `og:description` is the headline again and which names no image
   * (fetched 2026-10-20): a request per case for nothing. The slim card is
   * built for a headline alone.
   */
  if (police) return { inserted: fresh.length, enriched: 0, enrichFailed: 0 };

  const byGuid = new Map(rows.map((r) => [r.guid, r]));

  /**
   * ONLY WHAT WAS ACTUALLY NEW gets an article fetch — `insertNewsItems`
   * returns exactly the rows the unique index let through. On a steady tick
   * that is a handful; on the first tick against an empty table it is the
   * whole feed, once.
   *
   * A story two sources carry is two rows, and so may be two fetches of the
   * same page, once each, ever. Accepted: DR's feeds, national and regional,
   * give a deck and an image for most items (16 of 20 in DR København's,
   * 2026-10-21), and an item with both is never fetched at all.
   */
  let enriched = 0;
  let enrichFailed = 0;
  for (const row of fresh) {
    const stored = byGuid.get(row.guid);
    // Nothing to look for: the feed already gave us both fields.
    if (stored?.summary && stored.imageUrl) continue;

    await sleep(FETCH_GAP_MS);
    /**
     * ONE ROW AT A TIME. The rows are already inserted, so a throw here used
     * to abandon the rest of the batch unenriched AND report the whole feed
     * as failed with nothing counted as inserted — three wrong answers for
     * one article page that misbehaved.
     */
    try {
      const meta = await fetchExternalPreview(row.url);
      if (!meta) continue;

      await withData(ANONYMOUS, (ctx) =>
        newsRepo.enrichNewsItem(ctx, row.id, {
          summary: stored?.summary ? null : meta.description,
          imageUrl: stored?.imageUrl ? null : meta.imageUrl,
        }),
      );
      enriched += 1;
    } catch (err) {
      enrichFailed += 1;
      console.warn(`[theta-news] enriching ${row.url} failed:`, err);
    }
  }

  return { inserted: fresh.length, enriched, enrichFailed };
}

/**
 * ONE POLICE CASE, ONE ROW. Politi Update publishes each update to a case as
 * an item of its own, linked `/pressemeddelelse/<case id>/<slug>?lang=da#sm-<message id>`.
 * KEYED ON THE CASE ID, not the link: an update may change the slug as well as
 * the headline ("efterlysning-af-41-arig-mand" became
 * "aflyst-efterlysning-af-41-arig-mand"; in the 2026-10-20 feeds about one
 * case in eight did), and keyed on the link that was two rows, the old one
 * keeping a headline the police had replaced. The newest message gives the
 * row its time, headline and link (without the fragment); the oldest's time
 * is kept as `firstPublishedAt` when it is earlier. `insertNewsItems({ bump })`
 * does the same against a case already stored.
 */
export function collapseCases(rows: newsRepo.NewsItemInsert[]): newsRepo.NewsItemInsert[] {
  const cases = new Map<string, newsRepo.NewsItemInsert>();
  for (const row of rows) {
    const url = row.url.split("#")[0]!;
    const caseId = /\/pressemeddelelse\/(\d+)\//.exec(url)?.[1];
    const guid = caseId ? `ritzau:${caseId}` : url;
    const seen = cases.get(guid);
    if (!seen) {
      cases.set(guid, { ...row, url, guid });
      continue;
    }
    const latest = row.publishedAt > seen.publishedAt ? { ...row, url } : seen;
    const first = Math.min(
      (seen.firstPublishedAt ?? seen.publishedAt).getTime(),
      row.publishedAt.getTime(),
    );
    cases.set(guid, {
      ...latest,
      guid,
      firstPublishedAt: first < latest.publishedAt.getTime() ? new Date(first) : null,
    });
  }
  return [...cases.values()];
}

function toRow(
  source: NewsSource,
  item: ParsedFeedItem,
  now: Date,
): newsRepo.NewsItemInsert {
  return {
    sourceId: source.id,
    guid: item.guid,
    url: item.url,
    title: item.title,
    summary: item.summary,
    imageUrl: item.imageUrl,
    /**
     * THE FALLBACK THE PARSER REFUSED TO MAKE. `parseFeed` answers null for an
     * item it cannot date, because it cannot tell a feed that dates nothing
     * from one malformed entry. Here there is a whole batch to compare
     * against, and ingest time is the honest approximation: it orders
     * correctly relative to everything else arriving on this tick, where a
     * NULL would need the column to be nullable and would sort the article out
     * of the feed entirely.
     */
    publishedAt: item.publishedAt ?? now,
  };
}
