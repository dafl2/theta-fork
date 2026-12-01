import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { DataContext } from "../../data/context.ts";
import { newsRepo, userFeaturesRepo } from "../../data/index.ts";
import {
  cursorFingerprint,
  decodeCursor,
  limitOf,
  pageInfo,
  paginationFields,
} from "../../http/cursor.ts";
import { AUTHENTICATED, defineRoute, PUBLIC } from "../../http/define-route.ts";
import { ok, okPage } from "../../http/envelope.ts";
import { Problem } from "../../http/problems.ts";
import { fetchRemoteImage, newsImages } from "../../modules/link-previews/image-proxy.ts";
import { hardenedHeaders } from "../../modules/media/serve.ts";
import { AREAS, categoriesFor, chipsFor, LOCAL_SOURCE_IDS, POLICE_SOURCE_IDS } from "./areas.ts";
import { findNewsSource, isPlaceholderImage, NEWS_SOURCES } from "./sources.ts";
import {
  NewsItemSchema,
  NewsPrefsBodySchema,
  NewsPrefsSchema,
  NewsSourceSchema,
} from "./schemas.ts";

/**
 * NYHEDSFEED — `GET /news` and `GET /news/sources`
 *
 * ---------------------------------------------------------------------------
 * WHY THIS IS NOT PART OF `GET /feed`
 * ---------------------------------------------------------------------------
 * Because ruling O-23 says the home feed is ONE stream on ONE id space, and it
 * says so as the conclusion of having tried the alternative: the feed used to
 * interleave a second stream (remote fediverse items), which is why its cursor
 * key was a `packKey([<sortedAt>, <stream tag>])` composite, why the
 * repositories took `id: null` at the boundary instant, and why the route
 * re-sorted a page SQL had already ordered.
 *
 * News has its own tab beside the feed (OSO-1075; until then the web mixed it
 * into the feed), fetched from this collection independently of `/feed`. So
 * this entire feature can be deleted, or turned off for everybody, without
 * touching the query that every member's home page depends on.
 *
 * ---------------------------------------------------------------------------
 * `PUBLIC`, AND WHAT THAT COSTS
 * ---------------------------------------------------------------------------
 * The response does not depend on who is asking: news is the same for every
 * reader, and `news_items_select USING (true)` says the same thing underneath.
 * Anonymous may therefore call it, which is honest — there is nothing here
 * that is not already on the public front pages and feeds it comes from.
 *
 * The per-reader half (OSO-1077) is stored now, so it follows the reader to
 * every device: whether they want news at all (`Me.enabledExperiments`), their
 * kommuner and their muted outlets (`/news/prefs`, which also hands back the
 * categories those make). It still never reaches `/news` itself except as the
 * `?sources=` the client asks for, which is why that route stays PUBLIC and
 * the same for everybody asking the same.
 */

/**
 * THE 48-HOUR ELIGIBILITY WINDOW, and the feature's whole volume story. Seven
 * unfiltered front pages produce a few hundred articles a day; a reader
 * returning after a fortnight must not be handed a fortnight of them.
 *
 * There used to be a `?since=` for the reader's own watermark, clamped to
 * this. The only client never sent it — news is "the recent stuff, capped",
 * not "what is new since you left" (`useNews` says why) — so it went.
 */
const MAX_WINDOW_MS = 48 * 60 * 60 * 1000;

/**
 * LOCAL SOURCES GET A WEEK (OSO-1076). A regional desk publishes a handful a
 * day, so 48 hours of it is often an empty list.
 */
const LOCAL_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * POLICE GET 30 DAYS (OSO-1119), the districts and the national units alike.
 * Politi is a category of its own now, and a quiet district's few messages a
 * week would leave it empty on a week's window. Decided with the testers'
 * feedback, 2026-10-21. The oldest of the three, so it is the query's floor.
 */
const POLICE_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

const NewsQuery = z.strictObject({
  ...paginationFields,
  /**
   * The media picker, as a comma-separated list of source ids. Absent means
   * every source — the default a reader who has never opened the panel gets.
   *
   * An id we do not recognise is DROPPED rather than refused: the source list
   * is a const that ships with a deploy, and a browser holding yesterday's
   * list in `localStorage` must not have its feed answer 400 until it
   * refreshes. Dropping every id (a picker with nothing valid left in it)
   * answers an empty page, which is what the reader asked for.
   */
  // Roomy enough for "Alle" with every source in it.
  sources: z.string().max(2048).optional(),
});

export async function newsRoutes(app: FastifyInstance): Promise<void> {
  defineRoute(app, {
    method: "GET",
    url: "/news",
    visibility: PUBLIC,
    summary: "Nyheder fra danske medier, nyeste først.",
    description:
      "Ingested RSS articles, newest first (an updated police case by its " +
      "update), cursor-paged (§1.3): police from the last 30 days, other local " +
      "sources from the last 7 days, the national press from the last 48 hours. " +
      "`sources` is a comma-separated list of ids from `GET /news/sources`, " +
      "usually a category's from `GET /news/prefs`. " +
      "Identical for every caller who asks for the same sources.",
    schema: { querystring: NewsQuery },
    response: { collection: NewsItemSchema },
    handler: async (request) => {
      const limit = limitOf(request.query);

      const since = new Date(Date.now() - MAX_WINDOW_MS);
      const localSince = new Date(Date.now() - LOCAL_WINDOW_MS);
      const policeSince = new Date(Date.now() - POLICE_WINDOW_MS);

      /**
       * Known ids only, and ORDERED, so that two readers with the same picker
       * selection in a different order share a cursor fingerprint rather than
       * minting two. `null` means "no filter", which is not the same as an
       * empty list — an empty list is a picker with everything switched off,
       * or a category whose every source is muted, and `?sources=` says so.
       */
      const requested =
        request.query.sources !== undefined
          ? request.query.sources.split(",").map((s) => s.trim())
          : null;
      const sourceIds = requested
        ? [...new Set(requested.filter((id) => NEWS_SOURCES.some((s) => s.id === id)))].sort()
        : null;

      const result = await request.data(async (ctx) => {
        /**
         * THE PICKER SELECTION IS IN THE FINGERPRINT. A cursor minted against
         * one selection paging a different one is exactly the silent
         * wrong-rows bug `cursorFingerprint`'s contract warns about — and the
         * panel makes changing the selection a single tap, so it is an
         * ordinary thing for a reader to do mid-scroll rather than a corner
         * case.
         *
         * THE WINDOWS ARE NOT, because each floor is `now - <window>` and `now`
         * moves between two requests: in the fingerprint, no page-two cursor
         * would ever match its page one. A floor does move under a long scroll, by
         * seconds — an article exactly on the boundary can drop out between
         * pages. That is the oldest row of the oldest page and nobody can tell.
         */
        const fingerprint = cursorFingerprint("news", sourceIds ? sourceIds.join(",") : "");
        const after = request.query.cursor
          ? decodeCursor(request.query.cursor, fingerprint)
          : null;

        const page = await newsRepo.newsPage(ctx, {
          limit,
          after,
          since,
          localSince,
          localSourceIds: [...LOCAL_SOURCE_IDS],
          policeSince,
          policeSourceIds: [...POLICE_SOURCE_IDS],
          sourceIds,
        });

        return {
          items: page.rows.map((row) => ({
            id: row.id,
            sourceId: row.sourceId,
            url: row.url,
            title: row.title,
            summary: row.summary,
            // Through our own route, never the outlet's address: scrolling the
            // tab must not hand every reader's IP address to every outlet. An
            // outlet's stand-in logo counts as no picture.
            imageUrl:
              row.imageUrl && !isPlaceholderImage(row.imageUrl) ? newsImagePath(row.id) : null,
            // An updated case sorts by its latest update, which is what the
            // stored `published_at` became; its first message is kept aside.
            publishedAt: (row.firstPublishedAt ?? row.publishedAt).toISOString(),
            updatedAt: row.firstPublishedAt ? row.publishedAt.toISOString() : null,
          })),
          page: pageInfo({ limit, hasMore: page.hasMore, fingerprint, last: page.last }),
        };
      });

      return okPage(result.items, result.page);
    },
  });

  defineRoute(app, {
    method: "GET",
    url: "/news/sources",
    visibility: PUBLIC,
    summary: "De medier, nyhedsfeedet henter fra.",
    description:
      "The outlets the ingest polls, for the outlet switches in the Nyheder " +
      "tab's settings and each card's source name and kind. A const in the repo rather than a table, so this endpoint is " +
      "the client's only copy of the list.",
    schema: { querystring: z.strictObject({ ...paginationFields }) },
    response: { collection: NewsSourceSchema },
    handler: async (request) => {
      /**
       * A CURSOR PAGE OVER A CONSTANT ARRAY, which looks like ceremony and is
       * not: D4 admits no exceptions, and paging is the one thing that cannot
       * be added to a collection after clients have shipped against it. The
       * list was seven long when this was written and is forty-one since
       * OSO-1076, more than the default page: a client asks `limit=100`.
       */
      const limit = limitOf(request.query);
      const fingerprint = cursorFingerprint("news-sources");
      const after = request.query.cursor
        ? decodeCursor(request.query.cursor, fingerprint)
        : null;

      // The array's own order is the sort; `id` here is the 1-based position,
      // which is what the keyset resumes from.
      const start = after ? after.id : 0;
      const window = NEWS_SOURCES.slice(start, start + limit + 1);
      const hasMore = window.length > limit;
      const items = hasMore ? window.slice(0, limit) : window;

      return okPage(
        items.map((s) => ({
          id: s.id,
          name: s.name,
          kind: s.kind ?? ("press" as const),
          coverage: LOCAL_SOURCE_IDS.has(s.id) ? ("local" as const) : ("national" as const),
          iconUrl: newsIconPath(s.id),
        })),
        pageInfo({
          limit,
          hasMore,
          fingerprint,
          last: items.length
            ? { unpinned: true, key: "", id: start + items.length }
            : null,
        }),
      );
    },
  });

  defineRoute(app, {
    method: "GET",
    url: "/news/sources/:id/icon",
    /**
     * UNSIGNED, because the route builds the address itself: the set of things
     * it can be made to fetch is the icons in `sources.ts`, the same bound as
     * the YouTube poster route. And an unsigned URL never expires, so a tab
     * that keeps `GET /news/sources` forever keeps its icons too.
     */
    visibility: PUBLIC,
    summary: "Et medies ikon, hentet gennem os.",
    description:
      "The outlet's icon from its own site, fetched by us rather than by the " +
      "reader, so that the Nyheder tab does not send every reader's IP address " +
      "to every outlet. 404 for an unknown outlet or an icon we cannot fetch.",
    schema: { params: z.strictObject({ id: z.string().max(64) }) },
    response: { bytes: true, contentType: "image/*" },
    handler: async (request, reply) => {
      const source = findNewsSource(request.params.id);
      const image = source ? await fetchRemoteImage(source.iconUrl, newsImages) : null;
      if (!image) throw new Problem("notFound");

      hardenedHeaders(reply);
      return reply
        .header("cache-control", "public, max-age=86400")
        .type(image.contentType)
        .send(image.bytes);
    },
  });

  defineRoute(app, {
    method: "GET",
    url: "/news/:id/image",
    /**
     * UNSIGNED, like the icons: the route reads the address from the stored
     * row, so it can only ever fetch an article picture we already hold. A
     * signed proxy link expires within two hours, and the tab keeps its pages
     * far longer than that; this address lives as long as the article does.
     * A takedown (a deleted row) is gone within the hour: up to 50 minutes in
     * our cache (`newsImages`) plus ten in the reader's.
     */
    visibility: PUBLIC,
    summary: "En nyheds billede, hentet gennem os.",
    description:
      "The article's picture, fetched by us rather than by the reader, so " +
      "that the Nyheder tab does not send every reader's IP address to every " +
      "outlet. 404 for an unknown article, one without a picture, or a " +
      "picture we cannot fetch.",
    schema: {
      params: z.strictObject({
        // Digits only, unlike `z.coerce.number()`, which also takes `1e3` and `0x10`.
        id: z.string().regex(/^[1-9][0-9]{0,14}$/),
      }),
    },
    response: { bytes: true, contentType: "image/*" },
    handler: async (request, reply) => {
      const remote = await request.data((ctx) => newsRepo.imageUrlOf(ctx, Number(request.params.id)));
      const image =
        remote && !isPlaceholderImage(remote) ? await fetchRemoteImage(remote, newsImages) : null;
      if (!image) throw new Problem("notFound");

      hardenedHeaders(reply);
      return reply
        .header("cache-control", "public, max-age=600")
        .type(image.contentType)
        .send(image.bytes);
    },
  });

  defineRoute(app, {
    method: "GET",
    url: "/news/prefs",
    visibility: AUTHENTICATED,
    summary: "Mine nyhedsindstillinger og de kategorier, de giver.",
    description:
      "The reader's kommuner and muted outlets (OSO-1077), and the four " +
      "categories over the Nyheder tab they make (OSO-1119), each with its " +
      "source ids minus the muted ones: `local`, the local press of every " +
      "kommune; `national`, the national press; `police`, every kommune's " +
      "police district plus Rigspolitiet and NSK; `all`, the three together. " +
      "`chips` is superseded by `categories` and still computed for the apps " +
      "installed before it. 403 without the `news` grant. Before the first " +
      "opt-in, empty lists rather than 404.",
    response: { data: NewsPrefsSchema },
    handler: async (request) => {
      const user = request.requireUser();
      return ok(
        await request.data(async (ctx) => {
          await requireNewsGrant(ctx, user.id);
          return prefsDocument(
            (await newsRepo.findPrefs(ctx, user.id)) ?? { kommuner: [], mutedSourceIds: [] },
          );
        }),
      );
    },
  });

  defineRoute(app, {
    method: "PUT",
    url: "/news/prefs",
    unverified: "allowed",
    visibility: AUTHENTICATED,
    summary: "Gem mine nyhedsindstillinger.",
    description:
      "Both lists, whole. A token or source id this deploy does not know is " +
      "dropped rather than refused, and duplicates are dropped; the answer is " +
      "what was kept, with the categories (and the superseded chips) it makes. " +
      "403 without the `news` grant.",
    schema: { body: NewsPrefsBodySchema },
    response: { data: NewsPrefsSchema },
    handler: async (request) => {
      const user = request.requireUser();
      const prefs = {
        kommuner: [...new Set(request.body.kommuner.filter((t) => AREAS.has(t)))],
        mutedSourceIds: [
          ...new Set(
            request.body.mutedSourceIds.filter((id) => NEWS_SOURCES.some((s) => s.id === id)),
          ),
        ],
      };
      return ok(
        await request.data(async (ctx) => {
          await requireNewsGrant(ctx, user.id);
          await newsRepo.savePrefs(ctx, user.id, prefs, { overwrite: true });
          return prefsDocument(prefs);
        }),
      );
    },
  });
}

/** Granted, not opted in: the settings are reachable before the switch is. */
async function requireNewsGrant(ctx: DataContext, userId: number): Promise<void> {
  const grants = await userFeaturesRepo.listGrantedFeatures(ctx, userId);
  if (!grants.some((g) => g.feature === "news")) throw new Problem("forbidden");
}

function prefsDocument(prefs: newsRepo.NewsPrefs) {
  return {
    ...prefs,
    chips: chipsFor(prefs.kommuner, prefs.mutedSourceIds),
    categories: categoriesFor(prefs.kommuner, prefs.mutedSourceIds),
  };
}

/** Where a client loads an article's picture: our route, never the outlet's site. */
export function newsImagePath(itemId: number): string {
  return `/api/v1/news/${itemId}/image`;
}

/** Where a client loads an outlet's icon: our proxy route, never the outlet's site. */
export function newsIconPath(sourceId: string): string {
  return `/api/v1/news/sources/${encodeURIComponent(sourceId)}/icon`;
}
