import { afterAll, describe, expect, it, vi } from "vitest";
import { admin, closeFactories } from "../../factories.ts";

/**
 * THE HOURLY POLL'S BOOKKEEPING (OSO-854), against a real database with the
 * network mocked. One article page failing must cost exactly that article's
 * enrichment: the other rows still get theirs, the feed is not "failed", and
 * every inserted row is counted.
 */

const SOURCE = "test-ingest";

vi.mock("../../../src/experiments/news/sources.ts", () => ({
  NEWS_SOURCES: [{ id: "test-ingest", name: "Test", feedUrls: ["https://feed.example/rss"] }],
}));

vi.mock("../../../src/modules/link-previews/fetch.ts", () => ({
  fetchGuarded: vi.fn(async () => ({
    status: 200,
    finalUrl: "https://feed.example/rss",
    headers: new Headers(),
    // Dated long ago, so no other test's 48-hour window can see these rows.
    body: `<rss><channel>
      <item><title>Går i stykker</title><link>/broken</link><guid>ingest-broken</guid><pubDate>Mon, 02 Mar 2020 10:00:00 GMT</pubDate></item>
      <item><title>Virker</title><link>/works</link><guid>ingest-works</guid><pubDate>Mon, 02 Mar 2020 09:00:00 GMT</pubDate></item>
    </channel></rss>`,
  })),
  fetchExternalPreview: vi.fn(async (url: string) => {
    if (url.endsWith("/broken")) throw new Error("socket hang up");
    return { url, title: "Virker", description: "Et resumé", imageUrl: "https://feed.example/a.jpg", siteName: null };
  }),
}));

vi.mock("../../../src/sentry.ts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../../src/sentry.ts")>()),
  reportError: vi.fn(),
}));

const { runNewsIngestJob } = await import("../../../src/experiments/news/ingest.ts");
const { fetchGuarded } = await import("../../../src/modules/link-previews/fetch.ts");
const { reportError } = await import("../../../src/sentry.ts");

afterAll(async () => {
  await admin`DELETE FROM news_items WHERE source_id = ${SOURCE}`;
  await closeFactories();
});

describe("runNewsIngestJob", () => {
  it("enriches row by row: one failing article page is counted, and the rest go on", async () => {
    await admin`DELETE FROM news_items WHERE source_id = ${SOURCE}`;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const result = await runNewsIngestJob();

    expect(result).toEqual({
      sources: 1,
      unchanged: 0,
      failed: 0,
      inserted: 2,
      enriched: 1,
      enrichFailed: 1,
    });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("https://feed.example/broken"), expect.any(Error));

    const rows = await admin`
      SELECT guid, summary FROM news_items WHERE source_id = ${SOURCE} ORDER BY guid`;
    expect(rows.map((r) => [r["guid"], r["summary"]])).toEqual([
      ["ingest-broken", null],
      ["ingest-works", "Et resumé"],
    ]);
    warn.mockRestore();
  });

  it("reports a feed to Sentry from its third failed tick in a row, and starts over once it reads", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const tick = async (reachable: boolean) => {
      if (!reachable) vi.mocked(fetchGuarded).mockResolvedValueOnce(null);
      return (await runNewsIngestJob()).failed;
    };

    expect(await tick(false)).toBe(1);
    expect(await tick(false)).toBe(1);
    expect(reportError).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("tick 2 in a row"), expect.any(Error));

    await tick(false);
    expect(reportError).toHaveBeenCalledTimes(1);
    expect(reportError).toHaveBeenCalledWith(expect.any(Error), { where: "news-ingest:test-ingest" });

    // One good tick ends the streak: the next failure is the first again.
    expect(await tick(true)).toBe(0);
    await tick(false);
    expect(reportError).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});
