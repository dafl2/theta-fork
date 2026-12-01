import { describe, it, expect, vi, afterEach } from "vitest";

/**
 * WHAT THE FEED'S "Nyt på Theta" CARD IS ALLOWED TO SAY
 *
 * One reader for two surfaces: `/om` renders the record, the feed card shows
 * the last few days as counts. They must not be able to disagree about what a
 * day contains, which is why the directory walk and the category rules live in
 * one module.
 */
const files: Record<string, string[]> = {};
const contents: Record<string, string> = {};
vi.mock("fs", () => ({
  default: {
    existsSync: (dir: string) => dir in files,
    readdirSync: (dir: string) => files[dir] ?? [],
    readFileSync: (p: string) => contents[p] ?? "{}",
  },
}));

function seed(changelog: Record<string, unknown>[]) {
  const cwd = process.cwd();
  const cdir = `${cwd}/app/om/changelog`;
  files[cdir] = changelog.map((_, i) => `c${i}.json`);
  changelog.forEach((e, i) => (contents[`${cdir}/c${i}.json`] = JSON.stringify(e)));
}

afterEach(() => {
  for (const k of Object.keys(files)) delete files[k];
  for (const k of Object.keys(contents)) delete contents[k];
  vi.resetModules();
});

describe("recentDayCounts", () => {
  it("counts each category separately, newest day first", async () => {
    seed([
      { date: "2026-09-06", fikset: ["gammel"] },
      { date: "2026-09-08", tilfoejet: ["ny a", "ny b"], fikset: ["rettet"] },
      { date: "2026-09-07", aendret: ["anderledes"] },
    ]);
    const { recentDayCounts } = await import("../changelog");
    const days = recentDayCounts(3);

    expect(days.map((d) => d.date)).toEqual(["2026-09-08", "2026-09-07", "2026-09-06"]);
    expect(days[0].counts).toEqual({ tilfoejet: 2, aendret: 0, fikset: 1 });
    expect(days[0].total).toBe(3);
  });

  it("merges the several files a day is written in", async () => {
    seed([
      { date: "2026-09-08", tilfoejet: ["fra én sag"] },
      { date: "2026-09-08", fikset: ["fra en anden"] },
    ]);
    const { recentDayCounts } = await import("../changelog");
    expect(recentDayCounts()[0].counts).toEqual({ tilfoejet: 1, aendret: 0, fikset: 1 });
  });

  it("shows only as many days as asked for", async () => {
    seed(
      ["2026-09-01", "2026-09-02", "2026-09-03", "2026-09-04"].map((date) => ({
        date,
        fikset: ["noget"],
      })),
    );
    const { recentDayCounts } = await import("../changelog");
    expect(recentDayCounts(3)).toHaveLength(3);
    expect(recentDayCounts(3)[0].date).toBe("2026-09-04");
  });

  /** A day whose file holds an empty category is a header over nothing. */
  it("skips a day with no lines at all", async () => {
    seed([
      { date: "2026-09-09", tilfoejet: [] },
      { date: "2026-09-08", fikset: ["rigtigt"] },
    ]);
    const { recentDayCounts } = await import("../changelog");
    expect(recentDayCounts().map((d) => d.date)).toEqual(["2026-09-08"]);
  });

  it("says nothing at all when there is no changelog", async () => {
    const { recentDayCounts } = await import("../changelog");
    expect(recentDayCounts()).toEqual([]);
  });
});

/**
 * A DAY IS EVERY LINE IT HAS. There used to be a threshold here: past six
 * lines, `/om` showed a hand-written summary and folded the rest away. Both are
 * gone — every line now leads with its own bold header, so the day scans
 * without a second, separately-maintained copy of itself — and `loadChangelog`
 * is back to being one directory and nothing else.
 */
describe("loadChangelog", () => {
  it("keeps a day's lines in category order", async () => {
    seed([{ date: "2026-09-08", fikset: ["**Rettet** — noget"], tilfoejet: ["**Nyt** — andet"] }]);
    const { loadChangelog, allLines } = await import("../changelog");
    expect(allLines(loadChangelog()["2026-09-08"])).toEqual([
      "**Nyt** — andet",
      "**Rettet** — noget",
    ]);
  });

  it("holds no day it has no entries for", async () => {
    seed([{ date: "2026-09-08", fikset: ["**Nyt** — noget"] }]);
    const { loadChangelog } = await import("../changelog");
    expect(loadChangelog()["2026-09-09"]).toBeUndefined();
  });
});
