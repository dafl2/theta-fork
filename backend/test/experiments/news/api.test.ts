import type { FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { buildServer } from "../../../src/server.ts";
import { ANONYMOUS, withData } from "../../../src/data/context.ts";
import { newsRepo } from "../../../src/data/index.ts";
import { NEWS_SOURCES } from "../../../src/experiments/news/sources.ts";
import { admin, closeFactories } from "../../factories.ts";

// The picture route's SSRF guard resolves the host before fetching; the
// network is stubbed per test below, so DNS is too (see the proxy's own test).
vi.mock("node:dns/promises", () => ({
  lookup: async () => [{ address: "93.184.216.34", family: 4 }],
}));

/**
 * NYHEDSFEED — `GET /news` and `GET /news/sources`, against a real database.
 *
 * Three things are pinned here that this endpoint would otherwise get wrong
 * quietly:
 *
 *  1. THE 48-HOUR WINDOW. Seven unfiltered front pages is a few hundred
 *     articles a day; without a floor the news swallows the feed on the one
 *     visit that forms somebody's opinion of it. The window is the server's:
 *     there is no `?since=` to widen or narrow it.
 *  2. THE CURSOR CANNOT CROSS A FILTER. The picker selection is in the
 *     fingerprint, and the panel makes changing it a single tap — so paging
 *     one selection with another's cursor is an ordinary thing for a reader
 *     to do, not a corner case. It must be a 400 and not a page of silently
 *     wrong rows.
 *  3. AN UNKNOWN SOURCE ID IS DROPPED, NOT REFUSED. The source list ships with
 *     a deploy and the reader's selection lives in `localStorage`, so a
 *     browser WILL ask for an outlet that has just been removed. Answering 400
 *     would break that reader's feed until they cleared their storage.
 */

let app: FastifyInstance;
let bFreshId: number;

const CLIENT = { "x-theta-client": "theta-test/1.0" };
const SOURCE_A = NEWS_SOURCES[0]!.id;
const SOURCE_B = NEWS_SOURCES[1]!.id;

/** Minutes ago, as an instant. */
const ago = (minutes: number): Date => new Date(Date.now() - minutes * 60_000);

async function seedItem(input: {
  sourceId: string;
  guid: string;
  publishedAt: Date;
  title?: string;
  summary?: string | null;
  imageUrl?: string | null;
}): Promise<number> {
  const [row] = await admin`
    INSERT INTO news_items (source_id, guid, url, title, summary, image_url, published_at)
    VALUES (${input.sourceId}, ${input.guid},
            ${`https://example.dk/${input.guid}`},
            ${input.title ?? `Overskrift ${input.guid}`},
            ${input.summary ?? null}, ${input.imageUrl ?? null},
            ${input.publishedAt})
    RETURNING id`;
  return Number(row!["id"]);
}

const get = (url: string) => app.inject({ method: "GET", url, headers: CLIENT });

beforeAll(async () => {
  app = await buildServer();
  await app.ready();

  // A clean slate: this table is global, so a leftover row from another run
  // would page into the assertions below.
  await admin`DELETE FROM news_items`;

  await seedItem({ sourceId: SOURCE_A, guid: "a-fresh", publishedAt: ago(30) });
  bFreshId = await seedItem({
    sourceId: SOURCE_B,
    guid: "b-fresh",
    publishedAt: ago(60),
    imageUrl: "https://cdn.example.dk/b-fresh.jpg",
  });
  await seedItem({ sourceId: SOURCE_A, guid: "a-yesterday", publishedAt: ago(30 * 60) });
  // Outside the 48-hour window from every angle.
  await seedItem({ sourceId: SOURCE_A, guid: "a-ancient", publishedAt: ago(10 * 24 * 60) });
});

afterAll(async () => {
  await admin`DELETE FROM news_items`;
  await app.close();
  await closeFactories();
});

describe("GET /api/v1/news", () => {
  it("answers anonymously, newest first, inside the 48-hour window", async () => {
    const res = await get("/api/v1/news");
    expect(res.statusCode).toBe(200);

    const body = res.json<{ data: { title: string; publishedAt: string }[] }>();
    const times = body.data.map((i) => Date.parse(i.publishedAt));
    expect(times).toEqual([...times].sort((a, b) => b - a));

    // Three inside the window; the ten-day-old one is not reachable at all.
    expect(body.data).toHaveLength(3);
  });

  it("has no ?since= — the window is not the reader's to move", async () => {
    const res = await get(`/api/v1/news?since=${encodeURIComponent(ago(20 * 24 * 60).toISOString())}`);
    expect(res.statusCode).toBe(400);
  });

  it("filters to the chosen sources", async () => {
    const res = await get(`/api/v1/news?sources=${SOURCE_B}`);
    const body = res.json<{ data: { sourceId: string }[] }>();
    expect(body.data).toHaveLength(1);
    expect(body.data[0]?.sourceId).toBe(SOURCE_B);
  });

  it("drops an unknown source id instead of refusing the request", async () => {
    const res = await get(`/api/v1/news?sources=${SOURCE_B},et-nedlagt-medie`);
    expect(res.statusCode).toBe(200);
    expect(res.json<{ data: unknown[] }>().data).toHaveLength(1);
  });

  it("answers an empty page when every chosen source is unknown", async () => {
    /**
     * A picker with nothing valid left in it is not the same as no picker: it
     * is a reader who has switched everything off, and an empty page is what
     * they asked for. Falling back to "all sources" here would turn a removed
     * outlet into a feed that suddenly shows everything.
     */
    const res = await get("/api/v1/news?sources=et-nedlagt-medie");
    expect(res.statusCode).toBe(200);
    expect(res.json<{ data: unknown[] }>().data).toEqual([]);
  });

  it("answers an empty page for `?sources=` with nothing in it (a chip with every source muted)", async () => {
    const res = await get("/api/v1/news?sources=");
    expect(res.statusCode).toBe(200);
    expect(res.json<{ data: unknown[] }>().data).toEqual([]);
  });

  it("pages, and its cursor does not cross a filter change", async () => {
    const first = await get("/api/v1/news?limit=2");
    const page = first.json<{
      data: { id: number }[];
      page: { hasMore: boolean; nextCursor: string };
    }>();
    expect(page.data).toHaveLength(2);
    expect(page.page.hasMore).toBe(true);

    const second = await get(`/api/v1/news?limit=2&cursor=${encodeURIComponent(page.page.nextCursor)}`);
    const rest = second.json<{ data: { id: number }[]; page: { hasMore: boolean } }>();
    expect(rest.data).toHaveLength(1);
    expect(rest.page.hasMore).toBe(false);
    // No row appears on both pages.
    const ids = [...page.data, ...rest.data].map((i) => i.id);
    expect(new Set(ids).size).toBe(3);

    // The same cursor against a different picker selection is a 400, not a
    // page of rows from the other list.
    const crossed = await get(
      `/api/v1/news?limit=2&sources=${SOURCE_A}&cursor=${encodeURIComponent(page.page.nextCursor)}`,
    );
    expect(crossed.statusCode).toBe(400);
    expect(crossed.json<{ error: { code: string } }>().error.code).toBe("cursorMismatch");
  });

  it("carries exactly the fields a card may show", async () => {
    const res = await get(`/api/v1/news?sources=${SOURCE_B}`);
    const [item] = res.json<{ data: Record<string, unknown>[] }>().data;
    expect(Object.keys(item ?? {}).sort()).toEqual([
      "id",
      "imageUrl",
      "publishedAt",
      "sourceId",
      "summary",
      "title",
      "updatedAt",
      "url",
    ]);
  });

  it("names our own picture route, never the publisher's CDN", async () => {
    const res = await get(`/api/v1/news?sources=${SOURCE_B}`);
    const [item] = res.json<{ data: { imageUrl: string | null }[] }>().data;
    expect(item?.imageUrl).toBe(`/api/v1/news/${bFreshId}/image`);
  });

  it("refuses a query parameter it does not know (§1.4)", async () => {
    expect((await get("/api/v1/news?limitt=5")).statusCode).toBe(400);
  });
});

describe("GET /api/v1/news/{id}/image", () => {
  const GIF = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");
  let fetched: string[] = [];

  beforeAll(() => {
    vi.stubGlobal("fetch", async (input: string | URL) => {
      fetched.push(input.toString());
      return input.toString().includes("not-an-image")
        ? new Response("<html>nope</html>", { status: 200, headers: { "content-type": "text/html" } })
        : new Response(GIF, { status: 200, headers: { "content-type": "image/gif" } });
    });
  });
  afterEach(() => {
    fetched = [];
  });
  afterAll(() => {
    vi.unstubAllGlobals();
  });

  it("serves the stored picture from us", async () => {
    const res = await get(`/api/v1/news/${bFreshId}/image`);
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toContain("image/gif");
    expect(fetched).toEqual(["https://cdn.example.dk/b-fresh.jpg"]);
  });

  it("is 404 for an article we do not hold, without going out", async () => {
    expect((await get("/api/v1/news/999999999/image")).statusCode).toBe(404);
    expect(fetched).toEqual([]);
  });

  it("is 404 for an article with no picture, without going out", async () => {
    const id = await seedItem({ sourceId: SOURCE_B, guid: "b-bare", publishedAt: ago(90) });
    try {
      expect((await get(`/api/v1/news/${id}/image`)).statusCode).toBe(404);
      expect(fetched).toEqual([]);
    } finally {
      await admin`DELETE FROM news_items WHERE id = ${id}`;
    }
  });

  it("is 404 when the outlet answers with something that is not a picture", async () => {
    const id = await seedItem({
      sourceId: SOURCE_B,
      guid: "b-html",
      publishedAt: ago(90),
      imageUrl: "https://cdn.example.dk/not-an-image.jpg",
    });
    try {
      expect((await get(`/api/v1/news/${id}/image`)).statusCode).toBe(404);
      expect(fetched).toEqual(["https://cdn.example.dk/not-an-image.jpg"]);
    } finally {
      await admin`DELETE FROM news_items WHERE id = ${id}`;
    }
  });

  it("takes digits only as an id, not `1e3` or `0x10`", async () => {
    expect((await get("/api/v1/news/1e3/image")).statusCode).toBe(400);
    expect((await get("/api/v1/news/0x10/image")).statusCode).toBe(400);
    expect(fetched).toEqual([]);
  });

  it("lets the reader keep a picture ten minutes, so a takedown is gone within the hour", async () => {
    const res = await get(`/api/v1/news/${bFreshId}/image`);
    expect(res.headers["cache-control"]).toBe("public, max-age=600");
  });

  it("treats an outlet's stand-in logo as no picture (OSO-1125)", async () => {
    const id = await seedItem({
      sourceId: SOURCE_B,
      guid: "b-logo",
      publishedAt: ago(90),
      // DR varies the query string by crop; the match ignores it.
      imageUrl: "https://asset.dr.dk/drdk/umbraco-images/oujpen2a/317.png?im=SmartCrop",
    });
    try {
      const res = await get(`/api/v1/news?sources=${SOURCE_B}`);
      const items = res.json<{ data: { id: number; imageUrl: string | null }[] }>().data;
      expect(items.find((i) => i.id === id)?.imageUrl).toBeNull();
      expect((await get(`/api/v1/news/${id}/image`)).statusCode).toBe(404);
      expect(fetched).toEqual([]);
    } finally {
      await admin`DELETE FROM news_items WHERE id = ${id}`;
    }
  });
});

describe("GET /api/v1/news/sources", () => {
  it("lists the outlets the ingest polls", async () => {
    const res = await get("/api/v1/news/sources?limit=100");
    expect(res.statusCode).toBe(200);

    const body = res.json<{ data: { id: string; kind: string; coverage: string }[] }>();
    expect(body.data.map((s) => s.id)).toEqual(NEWS_SOURCES.map((s) => s.id));
    // OSO-1076: what a card and the windows need to know about a source.
    const of = (id: string) => body.data.find((s) => s.id === id);
    expect(of("politiken")).toMatchObject({ kind: "press", coverage: "national" });
    expect(of("rigspolitiet")).toMatchObject({ kind: "police", coverage: "national" });
    expect(of("politi-fyn")).toMatchObject({ kind: "police", coverage: "local" });
    expect(of("tv2fyn")).toMatchObject({ kind: "press", coverage: "local", iconUrl: "/api/v1/news/sources/tv2fyn/icon" });
  });

  it("pages like every other collection (D4)", async () => {
    const first = await get("/api/v1/news/sources?limit=2");
    const page = first.json<{
      data: { id: string }[];
      page: { hasMore: boolean; nextCursor: string };
    }>();
    expect(page.data).toHaveLength(2);
    expect(page.page.hasMore).toBe(true);

    const second = await get(
      `/api/v1/news/sources?limit=2&cursor=${encodeURIComponent(page.page.nextCursor)}`,
    );
    const rest = second.json<{ data: { id: string }[] }>();
    expect(rest.data.map((s) => s.id)).toEqual(
      NEWS_SOURCES.slice(2, 4).map((s) => s.id),
    );
  });
});

describe("newestPublishedAt — the poller's If-Modified-Since", () => {
  it("returns a real Date once the table has rows", async () => {
    const at = await withData(ANONYMOUS, (ctx) =>
      newsRepo.newestPublishedAt(ctx, SOURCE_A),
    );

    /**
     * THE ASSERTION THAT MATTERS IS `instanceof Date`, and it is here because
     * the first version of this function returned `max(published_at)` typed as
     * `sql<Date | null>` — a TYPE ASSERTION, not a runtime mapper. The driver
     * handed back the string `2026-09-02 13:35:30.35767+00`, and the ingest's
     * `since.toUTCString()` threw `is not a function`: every source failed on
     * every tick, forever, from the moment the table stopped being empty.
     *
     * A suite that seeds nothing never sees it — the first run reads null,
     * sends no header and works. So this test seeds first, on purpose.
     */
    expect(at).toBeInstanceOf(Date);
    // The newest of the four seeded rows for this source is 30 minutes old.
    expect(Date.now() - at!.getTime()).toBeLessThan(60 * 60_000);
    // And it is a value an HTTP header can actually be built from.
    expect(() => at!.toUTCString()).not.toThrow();
  });

  it("returns null for a source with nothing stored", async () => {
    const at = await withData(ANONYMOUS, (ctx) =>
      newsRepo.newestPublishedAt(ctx, "et-medie-vi-aldrig-har-hentet"),
    );
    // No rows means no honest `If-Modified-Since`, so the poller sends none.
    expect(at).toBeNull();
  });
});

/**
 * OSO-1076: a local source stays a week, a national one 48 hours, and an
 * updated police case says when it was updated.
 */
describe("GET /api/v1/news — local sources", () => {
  beforeAll(async () => {
    await seedItem({ sourceId: "dr-fyn", guid: "fyn-5d", publishedAt: ago(5 * 24 * 60) });
    await seedItem({ sourceId: "dr-fyn", guid: "fyn-8d", publishedAt: ago(8 * 24 * 60) });
    await seedItem({ sourceId: SOURCE_B, guid: "b-5d", publishedAt: ago(5 * 24 * 60) });
    const id = await seedItem({ sourceId: "politi-fyn", guid: "sag", publishedAt: ago(10) });
    await admin`UPDATE news_items SET first_published_at = ${ago(90)} WHERE id = ${id}`;
  });

  it("serves local items for 7 days and national ones for 48 hours", async () => {
    const res = await get(`/api/v1/news?sources=dr-fyn,${SOURCE_B}`);
    const guids = res.json<{ data: { url: string }[] }>().data.map((i) => i.url.split("/").pop());
    expect(guids).toEqual(["b-fresh", "fyn-5d"]);
  });

  it("gives an updated case its first time and its update", async () => {
    const res = await get("/api/v1/news?sources=politi-fyn");
    const [item] = res.json<{ data: { publishedAt: string; updatedAt: string | null }[] }>().data;
    expect(Date.now() - Date.parse(item!.publishedAt)).toBeGreaterThan(80 * 60_000);
    expect(Date.now() - Date.parse(item!.updatedAt!)).toBeLessThan(20 * 60_000);

    const [article] = (await get(`/api/v1/news?sources=${SOURCE_B}`)).json<{
      data: { updatedAt: string | null }[];
    }>().data;
    expect(article!.updatedAt).toBeNull();
  });
});

/**
 * OSO-1119: police stay 30 days, the districts and the national units alike,
 * while the other local sources keep their week and the national press its
 * 48 hours. In one query, so one page holds all three windows.
 */
describe("GET /api/v1/news — police", () => {
  beforeAll(async () => {
    await seedItem({ sourceId: "politi-fyn", guid: "politi-20d", publishedAt: ago(20 * 24 * 60) });
    await seedItem({ sourceId: "rigspolitiet", guid: "rigs-20d", publishedAt: ago(20 * 24 * 60) });
    await seedItem({ sourceId: "politi-fyn", guid: "politi-31d", publishedAt: ago(31 * 24 * 60) });
    await seedItem({ sourceId: "tv2fyn", guid: "tv2fyn-20d", publishedAt: ago(20 * 24 * 60) });
    await seedItem({ sourceId: SOURCE_B, guid: "b-3d", publishedAt: ago(3 * 24 * 60) });
  });

  it("serves police for 30 days, other local sources for 7 and the national press for 48 hours", async () => {
    const res = await get(`/api/v1/news?sources=politi-fyn,rigspolitiet,tv2fyn,dr-fyn,${SOURCE_B}`);
    const guids = res.json<{ data: { url: string }[] }>().data.map((i) => i.url.split("/").pop());
    // `sag` (10 minutes), `b-fresh`, `fyn-5d` from above; not `fyn-8d`, `b-5d`, `b-3d`,
    // `tv2fyn-20d` or the 31-day-old case.
    expect(guids.sort()).toEqual(["b-fresh", "fyn-5d", "politi-20d", "rigs-20d", "sag"]);
  });
});
