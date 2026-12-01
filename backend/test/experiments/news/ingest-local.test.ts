import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { admin, closeFactories } from "../../factories.ts";

/**
 * THE LOCAL SOURCES' TWO INGEST RULES (OSO-1076), against a real database with
 * the network mocked:
 *
 *  1. A police case's updates are ONE row, even when an update changes the
 *     link's slug: the latest time sorts it and its headline and link are
 *     the latest, the first time is kept, and nothing is fetched for it.
 *  2. An article in a DR regional feed and a DR national one is a row under
 *     EACH source (OSO-1118), whichever feed carried it first, and so is one
 *     that two regional feeds carry.
 *  3. A police message with no readable date is skipped.
 */

const FEEDS: Record<string, string> = {};

vi.mock("../../../src/experiments/news/sources.ts", () => ({
  NEWS_SOURCES: [
    { id: "dr", name: "DR Nyheder", feedUrls: ["https://dr.example/indland"] },
    { id: "dr-kbh", name: "DR København", feedUrls: ["https://dr.example/kbh"] },
    { id: "dr-fyn", name: "DR Fyn", feedUrls: ["https://dr.example/fyn"] },
    { id: "politi-fyn", name: "Fyns Politi", kind: "police", feedUrls: ["https://politi.example/fyn"] },
  ],
}));

vi.mock("../../../src/modules/link-previews/fetch.ts", () => ({
  fetchGuarded: vi.fn(async (url: string) => ({
    status: 200,
    finalUrl: url,
    headers: new Headers(),
    body: `<rss><channel>${FEEDS[url] ?? ""}</channel></rss>`,
  })),
  fetchExternalPreview: vi.fn(async () => null),
}));

const { runNewsIngestJob } = await import("../../../src/experiments/news/ingest.ts");
const { fetchExternalPreview } = await import("../../../src/modules/link-previews/fetch.ts");

const SOURCES = ["dr", "dr-kbh", "dr-fyn", "politi-fyn"];
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000);
const item = (title: string, link: string, at: Date, guid = link) =>
  `<item><title>${title}</title><link>${link}</link><guid>${guid}</guid><pubDate>${at.toUTCString()}</pubDate></item>`;

// A real case's two links (Nordjyllands Politi, 2026-10-20): the update
// changed the slug, and the feed rewrote BOTH messages to the new headline.
const CASE = "https://via.ritzau.dk/pressemeddelelse/15219976/efterlysning-af-41-arig-mand?lang=da";
const CASE_UPDATED = "https://via.ritzau.dk/pressemeddelelse/15219976/aflyst-efterlysning-af-41-arig-mand?lang=da";
const STORY = "https://www.dr.dk/nyheder/indland/en-historie";
const REGIONAL = "https://www.dr.dk/nyheder/regionale/to-regioner";

const rows = () => admin`
  SELECT source_id, url, title, published_at, first_published_at FROM news_items
   WHERE source_id IN ${admin(SOURCES)} ORDER BY source_id, url`;

beforeAll(async () => {
  await admin`DELETE FROM news_items WHERE source_id IN ${admin(SOURCES)}`;
});

afterAll(async () => {
  await admin`DELETE FROM news_items WHERE source_id IN ${admin(SOURCES)}`;
  await closeFactories();
});

describe("runNewsIngestJob — local sources", () => {
  it("folds a police case's updates into one row, by case id, and fetches no page for it", async () => {
    const police = async () => (await rows()).filter((r) => r["source_id"] === "politi-fyn");
    // Fixed instants a whole second apart: pubDate carries no milliseconds.
    const first = new Date(Math.floor(ago(120).getTime() / 1000) * 1000);
    const update = new Date(first.getTime() + 60 * 60_000);
    const ORIGINAL = "Efterlysning af 41 årig mand.";
    const AFLYST = "*AFLYST* Efterlysning af 41 årig mand.";

    FEEDS["https://politi.example/fyn"] = item(ORIGINAL, `${CASE}#sm-15219976`, first);
    await runNewsIngestJob();
    expect(await police()).toEqual([
      { source_id: "politi-fyn", url: CASE, title: ORIGINAL, published_at: first, first_published_at: null },
    ]);

    // The update, under a new slug, with the old message's headline rewritten.
    FEEDS["https://politi.example/fyn"] =
      item(AFLYST, `${CASE_UPDATED}#sm-15220340`, update) + item(AFLYST, `${CASE}#sm-15219976`, first);
    await runNewsIngestJob();
    // A tick with nothing new changes nothing.
    await runNewsIngestJob();
    expect(await police()).toEqual([
      { source_id: "politi-fyn", url: CASE_UPDATED, title: AFLYST, published_at: update, first_published_at: first },
    ]);

    // A headline rewritten with no new message (a name taken out) is taken too.
    FEEDS["https://politi.example/fyn"] = FEEDS["https://politi.example/fyn"].replaceAll(AFLYST, "Navn fjernet");
    await runNewsIngestJob();
    expect(await police()).toEqual([
      { source_id: "politi-fyn", url: CASE_UPDATED, title: "Navn fjernet", published_at: update, first_published_at: first },
    ]);

    expect(fetchExternalPreview).not.toHaveBeenCalledWith(expect.stringContaining("ritzau"));
  });

  it("stores a story in DR's national and regional feeds under each, so it is local news too", async () => {
    const at = new Date(Math.floor(ago(30).getTime() / 1000) * 1000);
    // Same link and guid in both, as DR's feeds have them.
    FEEDS["https://dr.example/indland"] = item("En historie", STORY, at, "urn:dr:1");
    FEEDS["https://dr.example/kbh"] = item("En historie", STORY, at, "urn:dr:1");

    // Twice: the second tick adds no third row.
    await runNewsIngestJob();
    await runNewsIngestJob();

    expect((await rows()).filter((r) => r["url"] === STORY).map((r) => r["source_id"])).toEqual([
      "dr",
      "dr-kbh",
    ]);
  });

  it("keeps the national copy of a story a regional desk carried first", async () => {
    // The other order. The old dedupe dropped THIS national copy: a national
    // feed checked its links against every source.
    const LATER = "https://www.dr.dk/nyheder/indland/foerst-regionalt";
    const at = new Date(Math.floor(ago(25).getTime() / 1000) * 1000);
    FEEDS["https://dr.example/indland"] = "";
    FEEDS["https://dr.example/kbh"] = item("Først regionalt", LATER, at, "urn:dr:3");
    await runNewsIngestJob();
    FEEDS["https://dr.example/indland"] = item("Først regionalt", LATER, at, "urn:dr:3");
    await runNewsIngestJob();

    expect((await rows()).filter((r) => r["url"] === LATER).map((r) => r["source_id"])).toEqual([
      "dr",
      "dr-kbh",
    ]);
  });

  it("keeps a story two regional feeds carry under each, so both regions see it", async () => {
    const at = new Date(Math.floor(ago(20).getTime() / 1000) * 1000);
    FEEDS["https://dr.example/indland"] = "";
    FEEDS["https://dr.example/kbh"] = item("To regioner", REGIONAL, at, "urn:dr:2");
    FEEDS["https://dr.example/fyn"] = item("To regioner", REGIONAL, at, "urn:dr:2");

    await runNewsIngestJob();

    expect((await rows()).filter((r) => r["url"] === REGIONAL).map((r) => r["source_id"])).toEqual([
      "dr-fyn",
      "dr-kbh",
    ]);
  });

  it("skips a police message it cannot date, rather than raising its case on every run", async () => {
    const UNDATED = "https://via.ritzau.dk/pressemeddelelse/15230000/udateret?lang=da";
    FEEDS["https://politi.example/fyn"] = `<item><title>Udateret</title><link>${UNDATED}</link><guid>${UNDATED}</guid></item>`;

    // The other feeds answer normally, so the one failure is the police feed's.
    FEEDS["https://dr.example/indland"] = item("En historie", STORY, ago(30), "urn:dr:1");
    // A feed with nothing datable is a failure (a changed date format), not a quiet day.
    expect((await runNewsIngestJob()).failed).toBe(1);

    expect((await rows()).filter((r) => r["url"] === UNDATED)).toEqual([]);
  });
});
