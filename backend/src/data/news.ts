import { and, desc, eq, gte, inArray, or, sql } from "drizzle-orm";
import { newsItems, newsPrefs } from "../db/schema/index.ts";
import type { DataContext } from "./context.ts";
import { timestampKey } from "../http/cursor.ts";
import type { CursorPosition } from "../http/cursor.ts";

/**
 * NYHEDSFEED — reads for `GET /news`, the writes the ingest job makes, and a
 * reader's own news settings.
 *
 * NO VIEWER PREDICATE ON `news_items`, and that is the unusual thing about it
 * worth stating out loud. Every other repository here narrows by what the
 * viewer may see; news is identical for everybody, signed in or not, which is
 * what `visibility: PUBLIC` on the route declares and what
 * `news_items_select USING (true)` enforces underneath. A reviewer looking for
 * the missing scope should find this paragraph rather than a bug.
 *
 * The per-reader half (OSO-1077) is `news_prefs`: which kommuner, which outlets
 * muted. It decides which `sources` a client ASKS for; `/news` itself still
 * answers the same to everybody who asks the same.
 */

export interface NewsItemRow {
  id: number;
  sourceId: string;
  url: string;
  title: string;
  summary: string | null;
  imageUrl: string | null;
  publishedAt: Date;
  firstPublishedAt: Date | null;
}

const columns = {
  id: newsItems.id,
  sourceId: newsItems.sourceId,
  url: newsItems.url,
  title: newsItems.title,
  summary: newsItems.summary,
  imageUrl: newsItems.imageUrl,
  publishedAt: newsItems.publishedAt,
  firstPublishedAt: newsItems.firstPublishedAt,
};

/**
 * One page of news, newest first.
 *
 * THREE WINDOWS, set by the route and the same for every reader: `since` for
 * national sources (48 hours), `localSince` for `localSourceIds` (7 days; a
 * regional desk publishes a handful a day, not a few hundred) and
 * `policeSince` for `policeSourceIds` (30 days, OSO-1119), whichever is the
 * widest a source falls under (a district is both local and police). Plain
 * filters in one query, not a second cursor. The widest window among the
 * sources asked for is also the plain floor the scan of
 * `news_items_published_at_idx` stops at (`floorOf`), so a page without police
 * sources does not walk 30 days of rows to find 48 hours' worth.
 */
function floorOf(input: {
  since: Date;
  localSince: Date;
  localSourceIds: readonly string[];
  policeSince: Date;
  policeSourceIds: readonly string[];
  sourceIds: string[] | null;
}): Date {
  const asked = (ids: readonly string[]) =>
    ids.some((id) => !input.sourceIds || input.sourceIds.includes(id));
  const windows = [input.since];
  if (asked(input.localSourceIds)) windows.push(input.localSince);
  if (asked(input.policeSourceIds)) windows.push(input.policeSince);
  return new Date(Math.min(...windows.map((d) => d.getTime())));
}

export async function newsPage(
  ctx: DataContext,
  input: {
    limit: number;
    after: CursorPosition | null;
    since: Date;
    localSince: Date;
    localSourceIds: readonly string[];
    policeSince: Date;
    policeSourceIds: readonly string[];
    sourceIds: string[] | null;
  },
): Promise<{ rows: NewsItemRow[]; hasMore: boolean; last: CursorPosition | null }> {
  const where = [];

  where.push(gte(newsItems.publishedAt, floorOf(input)));
  where.push(
    or(
      gte(newsItems.publishedAt, input.since),
      and(
        gte(newsItems.publishedAt, input.localSince),
        inArray(newsItems.sourceId, [...input.localSourceIds]),
      ),
      inArray(newsItems.sourceId, [...input.policeSourceIds]),
    )!,
  );

  /**
   * THE MEDIA PICKER, APPLIED IN SQL RATHER THAN IN THE BROWSER. Filtering
   * client-side would page wrongly: a page of twenty from which the client
   * drops fifteen is a page of five, and `hasMore` would be describing a list
   * the reader never sees. The chosen ids are part of the cursor fingerprint
   * at the route, so a cursor cannot cross from one selection to another.
   */
  if (input.sourceIds) where.push(inArray(newsItems.sourceId, input.sourceIds));

  if (input.after) {
    // The same row-comparison keyset the rest of the service uses, matching
    // `news_items_published_at_idx` exactly.
    where.push(
      sql`(${newsItems.publishedAt}, ${newsItems.id}) < (${input.after.key}::timestamptz, ${input.after.id})`,
    );
  }

  const rows = (await ctx.tx
    .select({
      ...columns,
      // Selected as text at full microsecond precision — see the long note in
      // src/data/documents.ts for what a millisecond-rounded cursor key does
      // to a page boundary.
      sortKey: sql<string>`${newsItems.publishedAt}::text`,
    })
    .from(newsItems)
    .where(where.length ? and(...where) : undefined)
    .orderBy(desc(newsItems.publishedAt), desc(newsItems.id))
    .limit(input.limit + 1)) as (NewsItemRow & { sortKey: string })[];

  const hasMore = rows.length > input.limit;
  const page = hasMore ? rows.slice(0, input.limit) : rows;
  const tail = page.at(-1);

  return {
    rows: page,
    hasMore,
    last: tail ? { unpinned: true, key: timestampKey(tail.sortKey), id: tail.id } : null,
  };
}

export interface NewsItemInsert {
  sourceId: string;
  guid: string;
  url: string;
  title: string;
  summary: string | null;
  imageUrl: string | null;
  publishedAt: Date;
  /** Only for a police case the batch already holds an update of (`ingest.ts`). */
  firstPublishedAt?: Date | null;
}

/**
 * Insert whatever of this batch we have not seen, and report which ones were
 * actually new.
 *
 * `bump` IS FOR POLICE CASES (OSO-1076): a case already stored takes a NEWER
 * message's time as its `published_at`, so an updated case rises in the list,
 * and that message's link; it keeps its first message's time in
 * `first_published_at` (null while there is only one time). It also takes the
 * batch's headline whenever it differs, newer message or not: the feed
 * rewrites every message of a case to the latest headline, and the old one may
 * carry a name the police have since removed. Those rows come back too; the
 * caller enriches nothing from police, so it can tell nothing apart by it.
 *
 * `ON CONFLICT DO NOTHING` AGAINST `news_items_source_id_guid_key`, rather than
 * reading the guids first and inserting the difference. The job runs hourly
 * against feeds that mostly have not changed, so nearly every row in every
 * batch is already there; a read-then-write would still be racing a retry of
 * itself, and the index has to be right anyway.
 *
 * `returning()` IS WHAT MAKES THE OPENGRAPH STEP AFFORDABLE. Only rows that
 * came back are new, so only they are worth fetching an article page for — the
 * difference between ~50 fetches on the first tick and ~50 every hour forever.
 *
 * It returns the GUID and not just the url, because the guid is the key this
 * table is unique on and the url is not: two feed entries pointing at the same
 * article (a live blog re-published under a second guid) would otherwise both
 * match the same batch row when the caller pairs the results back up.
 *
 * Runs on the UNPRIVILEGED connection with no viewer (`withData(ANONYMOUS,…)`),
 * not the BYPASSRLS one every notification job uses. `news_items` has a
 * permissive policy because an article has no owner to scope it to, so the job
 * needs no privilege — and needing less is what `test/chokepoint.test.ts` asks
 * of a job that is not a notification.
 */
export async function insertNewsItems(
  ctx: DataContext,
  items: NewsItemInsert[],
  opts: { bump?: boolean } = {},
): Promise<{ id: number; guid: string; url: string }[]> {
  if (items.length === 0) return [];

  const insert = ctx.tx.insert(newsItems).values(items);
  const target = [newsItems.sourceId, newsItems.guid];
  return (
    opts.bump
      ? insert.onConflictDoUpdate({
          target,
          set: {
            publishedAt: sql`greatest(news_items.published_at, excluded.published_at)`,
            title: sql`excluded.title`,
            url: sql`CASE WHEN excluded.published_at > news_items.published_at
                          THEN excluded.url ELSE news_items.url END`,
            firstPublishedAt: sql`nullif(
              least(coalesce(news_items.first_published_at, news_items.published_at),
                    coalesce(excluded.first_published_at, excluded.published_at)),
              greatest(news_items.published_at, excluded.published_at))`,
          },
          setWhere: sql`excluded.published_at > news_items.published_at
                        OR excluded.title <> news_items.title`,
        })
      : insert.onConflictDoNothing({ target })
  ).returning({ id: newsItems.id, guid: newsItems.guid, url: newsItems.url });
}

/**
 * Fill in the deck and the image an article's own page gave us, for a row the
 * feed left thin.
 *
 * Only ever WIDENS: a `null` from the crawl leaves whatever the feed said in
 * place. DR's feed carries neither field for any article, so without this step
 * every DR card in the product would be a bare headline.
 */
export async function enrichNewsItem(
  ctx: DataContext,
  id: number,
  patch: { summary: string | null; imageUrl: string | null },
): Promise<void> {
  const set: Record<string, unknown> = {};
  if (patch.summary) set["summary"] = patch.summary;
  if (patch.imageUrl) set["imageUrl"] = patch.imageUrl;
  if (Object.keys(set).length === 0) return;

  await ctx.tx
    .update(newsItems)
    .set(set)
    .where(sql`${newsItems.id} = ${id}`);
}

/** The picture address stored for one article, or null. */
export async function imageUrlOf(ctx: DataContext, id: number): Promise<string | null> {
  const [row] = await ctx.tx
    .select({ imageUrl: newsItems.imageUrl })
    .from(newsItems)
    .where(eq(newsItems.id, id))
    .limit(1);
  return row?.imageUrl ?? null;
}

/**
 * The newest `published_at` we hold for one source — the instant the poller
 * sends as `If-Modified-Since`.
 *
 * THIS IS WHY THERE IS NO SECOND TABLE. A feed poller usually stores a
 * per-source ETag and Last-Modified; here the newest article we have already
 * IS a true statement about what we hold, so the conditional request comes out
 * of the data instead of out of bookkeeping that has to be kept in step with
 * it. An unchanged feed answers 304 and costs one request and no parse.
 *
 * ORDER BY … LIMIT 1, AND NOT `max(published_at)`. The aggregate version of
 * this function shipped for about an hour and was wrong in a way no test could
 * see: `sql<Date | null>` is a TYPE ASSERTION and not a runtime mapper, so the
 * driver handed back the raw string `2026-09-02 13:35:30.35767+00`, and
 * `since.toUTCString()` in the ingest threw `is not a function`. Every source
 * failed, every tick — but only once the table had a row in it, so a suite
 * that starts from an empty database saw a green first run forever.
 *
 * Selecting the COLUMN puts drizzle's own mapper for `timestamptz` in the
 * path, which returns a real `Date`. The cost is a sort where an aggregate
 * would have scanned, on a few hundred rows per source. That is not a cost.
 */
export async function newestPublishedAt(
  ctx: DataContext,
  sourceId: string,
): Promise<Date | null> {
  const [row] = await ctx.tx
    .select({ at: newsItems.publishedAt })
    .from(newsItems)
    .where(eq(newsItems.sourceId, sourceId))
    .orderBy(desc(newsItems.publishedAt))
    .limit(1);
  return row?.at ?? null;
}

export interface NewsPrefs {
  kommuner: string[];
  mutedSourceIds: string[];
}

/** A reader's news settings, or null before their first opt-in. Own row only (RLS). */
export async function findPrefs(ctx: DataContext, userId: number): Promise<NewsPrefs | null> {
  const [row] = await ctx.tx
    .select({ kommuner: newsPrefs.kommuner, mutedSourceIds: newsPrefs.mutedSourceIds })
    .from(newsPrefs)
    .where(eq(newsPrefs.userId, userId));
  return row ?? null;
}

/**
 * Store them whole. `overwrite: false` is the first opt-in's prefill, which
 * must never replace what a reader already chose.
 */
export async function savePrefs(
  ctx: DataContext,
  userId: number,
  prefs: NewsPrefs,
  opts: { overwrite: boolean },
): Promise<void> {
  const insert = ctx.tx.insert(newsPrefs).values({ userId, ...prefs });
  await (opts.overwrite
    ? insert.onConflictDoUpdate({
        target: newsPrefs.userId,
        set: { ...prefs, updatedAt: new Date() },
      })
    : insert.onConflictDoNothing({ target: newsPrefs.userId }));
}
