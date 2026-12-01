import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  AREAS,
  categoriesFor,
  chipsFor,
  GRONLAND,
  KOMMUNER,
  LOCAL_SOURCE_IDS,
  NATIONAL_SOURCE_IDS,
  suggestedKommuner,
} from "../../../src/experiments/news/areas.ts";
import { CORRECTIONS, POSTNUMRE } from "../../../src/experiments/news/postnumre.ts";
import { NEWS_SOURCES } from "../../../src/experiments/news/sources.ts";

/**
 * THE KOMMUNE TABLES (OSO-1076), held to the dataset the clients pick from.
 *
 * `locations.json` is the web's vendored copy; the backend cannot read it at
 * runtime (its image is `backend/` alone), so `areas.ts` and `postnumre.ts`
 * carry what they need of it, and this file is what keeps them the same.
 */

type Entry = { type: string; navn: string; lat: number; lon: number };
const LOCATIONS = JSON.parse(
  readFileSync(new URL("../../../../next-app/lib/data/locations.json", import.meta.url), "utf8"),
) as Record<string, Entry>;
const kommuner = Object.entries(LOCATIONS).filter(([, e]) => e.type === "kommune");

const source = (id: string) => NEWS_SOURCES.find((s) => s.id === id);
const DR = new Set(NEWS_SOURCES.filter((s) => s.id.startsWith("dr-")).map((s) => s.id));
const TV2 = new Set(
  NEWS_SOURCES.filter((s) => s.feedUrls.some((u) => /\/\/www\.tv(2)?[a-z]+\.dk\/rss$/.test(u))).map(
    (s) => s.id,
  ),
);

describe("KOMMUNER", () => {
  it("maps every kommune in locations.json to one police district, one DR desk and one TV 2 station", () => {
    expect(kommuner).toHaveLength(99);
    expect(Object.keys(KOMMUNER).sort()).toEqual(kommuner.map(([t]) => t.slice("kommune:".length)).sort());

    for (const [token, entry] of kommuner) {
      const row = KOMMUNER[token.slice("kommune:".length)]!;
      const [navn, politi, dr, tv2] = row;
      expect(navn, token).toBe(entry.navn);
      expect(source(politi)?.kind, `${navn}: ${politi}`).toBe("police");
      expect(DR.has(dr), `${navn}: ${dr}`).toBe(true);
      expect(TV2.has(tv2), `${navn}: ${tv2}`).toBe(true);
    }
    expect(TV2.size).toBe(8);
    expect(DR.size).toBe(9);
  });

  it("leaves exactly the national outlets, Rigspolitiet and NSK national", () => {
    // A local source no row names would silently become national: 48 hours,
    // in Landsdækkende, under nobody's kommune.
    expect([...NATIONAL_SOURCE_IDS].sort()).toEqual(
      ["altinget", "bt", "dr", "ekstra-bladet", "information", "jyllands-posten", "nsk", "politiken", "rigspolitiet"],
    );
    expect(LOCAL_SOURCE_IDS.size + NATIONAL_SOURCE_IDS.length).toBe(NEWS_SOURCES.length);
    expect(AREAS.get(GRONLAND)).toEqual(["politi-groenland", "knr", "sermitsiaq"]);
  });
});

describe("POSTNUMRE", () => {
  it("is the dataset's postnumre by the rule its header states, plus its corrections", () => {
    const expected: Record<string, string> = {};
    for (const [token, p] of Object.entries(LOCATIONS)) {
      if (p.type !== "postnummer") continue;
      // Named after a kommune, district suffix and all; else the nearest centre.
      const named = kommuner.find(([, k]) => k.navn === p.navn.replace(/\s+[A-ZÆØÅ]+$/, ""));
      let best = named;
      if (!best) {
        let bestD = Infinity;
        for (const k of kommuner) {
          const dx = (k[1].lon - p.lon) * Math.cos((p.lat * Math.PI) / 180);
          const d = dx * dx + (k[1].lat - p.lat) ** 2;
          if (d < bestD) [bestD, best] = [d, k];
        }
      }
      expected[token.slice("postnummer:".length)] = best![0].slice("kommune:".length);
    }
    // A correction that the rule already gets right is dead weight; one for a
    // postnummer the dataset does not have is a typo.
    for (const [nr, code] of Object.entries(CORRECTIONS)) {
      expect(expected[nr], nr).toBeDefined();
      expect(expected[nr], nr).not.toBe(code);
    }
    expect(POSTNUMRE).toEqual({ ...expected, ...CORRECTIONS });
  });

  it("puts the towns the nearest centre gets wrong in their own kommune", () => {
    const kommune = (nr: string) => KOMMUNER[POSTNUMRE[nr]!]![0];
    expect(kommune("9550")).toBe("Mariagerfjord"); // Mariager
    expect(kommune("8732")).toBe("Horsens"); // Hovedgård
    expect(kommune("4682")).toBe("Faxe"); // Tureby
    expect(kommune("2500")).toBe("København"); // Valby
    expect(kommune("2770")).toBe("Tårnby"); // Kastrup
    expect(kommune("9990")).toBe("Frederikshavn"); // Skagen
    expect(kommune("6300")).toBe("Sønderborg"); // Gråsten
    expect(kommune("9240")).toBe("Aalborg"); // Nibe
    expect(kommune("2880")).toBe("Gladsaxe"); // Bagsværd
    expect(kommune("4900")).toBe("Lolland"); // Nakskov
  });
});

describe("suggestedKommuner — the first opt-in's prefill", () => {
  it("takes a kommune as itself and a postnummer as its kommune", () => {
    expect(suggestedKommuner("kommune:0740")).toEqual(["kommune:0740"]);
    expect(suggestedKommuner("postnummer:6700")).toEqual(["kommune:0561"]); // Esbjerg, not Fanø
    expect(suggestedKommuner("postnummer:1050")).toEqual(["kommune:0101"]); // København K
    expect(suggestedKommuner("land:gl")).toEqual(["land:gl"]);
  });

  it("suggests nothing for a region, the whole country, or no location", () => {
    expect(suggestedKommuner("region:1082")).toEqual([]);
    expect(suggestedKommuner("land:dk")).toEqual([]);
    expect(suggestedKommuner("postnummer:0000")).toEqual([]);
    expect(suggestedKommuner(null)).toEqual([]);
  });
});

describe("chipsFor", () => {
  const HERNING = "kommune:0657";
  const SILKEBORG = "kommune:0740";
  const ODENSE = "kommune:0461";

  it("merges kommuner with the same sources into one chip, then the national chip, then Alle", () => {
    const chips = chipsFor([HERNING, ODENSE, SILKEBORG], []);
    expect(chips.map((c) => [c.kind, c.kommuner])).toEqual([
      ["local", [HERNING, SILKEBORG]],
      ["local", [ODENSE]],
      ["national", []],
      ["all", []],
    ]);
    expect(chips[0]!.sourceIds).toEqual(["politi-midtvestjylland", "dr-vest", "tvmidtvest"]);
    expect(chips[2]!.sourceIds).toEqual(NATIONAL_SOURCE_IDS);
    expect(chips[3]!.sourceIds.sort()).toEqual(
      [...chips[0]!.sourceIds, ...chips[1]!.sourceIds, ...NATIONAL_SOURCE_IDS].sort(),
    );
  });

  it("takes the muted out of every chip, and drops a local chip with nothing left", () => {
    const chips = chipsFor([HERNING, ODENSE], ["politiken", "dr-fyn", "politi-fyn", "tv2fyn"]);
    expect(chips.map((c) => c.kind)).toEqual(["local", "national", "all"]);
    expect(chips[1]!.sourceIds).not.toContain("politiken");
    expect(chips[2]!.sourceIds).not.toContain("dr-fyn");
  });

  it("is the national chip and Alle alone, the same, with no kommune", () => {
    const chips = chipsFor([], []);
    expect(chips.map((c) => c.kind)).toEqual(["national", "all"]);
    expect(chips[1]!.sourceIds).toEqual(chips[0]!.sourceIds);
  });
});

describe("categoriesFor (OSO-1119)", () => {
  const HERNING = "kommune:0657";
  const SILKEBORG = "kommune:0740";
  const ODENSE = "kommune:0461";
  const PRESS = ["dr", "politiken", "jyllands-posten", "information", "altinget", "ekstra-bladet", "bt"];
  const of = (cats: ReturnType<typeof categoriesFor>) =>
    Object.fromEntries(cats.map((c) => [c.kind, c.sourceIds]));

  it("is Lokalt, Landsdækkende, Politi and Alle, in that order, over every kommune picked", () => {
    // Two areas (Herning and Silkeborg are one) and Grønland.
    const cats = categoriesFor([HERNING, ODENSE, SILKEBORG, GRONLAND], []);
    expect(cats.map((c) => c.kind)).toEqual(["local", "national", "police", "all"]);
    expect(of(cats)).toEqual({
      local: ["dr-vest", "tvmidtvest", "dr-fyn", "tv2fyn", "knr", "sermitsiaq"],
      national: PRESS,
      police: ["politi-midtvestjylland", "politi-fyn", "politi-groenland", "rigspolitiet", "nsk"],
      all: [
        ...["dr-vest", "tvmidtvest", "dr-fyn", "tv2fyn", "knr", "sermitsiaq"],
        ...PRESS,
        ...["politi-midtvestjylland", "politi-fyn", "politi-groenland", "rigspolitiet", "nsk"],
      ],
    });
  });

  it("names a source two areas share once (København and Ballerup share DR and TV 2, not police)", () => {
    const { local, police } = of(categoriesFor(["kommune:0101", "kommune:0151"], []));
    expect(local).toEqual(["dr-kbh", "tv2kosmopol"]);
    expect(police).toEqual(["politi-koebenhavn", "politi-vestegn", "rigspolitiet", "nsk"]);
  });

  it("takes the muted out of every category, and keeps all four when one is left empty", () => {
    const cats = categoriesFor([ODENSE], ["dr-fyn", "tv2fyn", "politiken", "politi-fyn", "nsk"]);
    expect(of(cats)).toEqual({
      local: [],
      national: PRESS.filter((id) => id !== "politiken"),
      police: ["rigspolitiet"],
      all: [...PRESS.filter((id) => id !== "politiken"), "rigspolitiet"],
    });
  });

  it("is the national press and the national police alone with no kommune", () => {
    expect(of(categoriesFor([], []))).toEqual({
      local: [],
      national: PRESS,
      police: ["rigspolitiet", "nsk"],
      all: [...PRESS, "rigspolitiet", "nsk"],
    });
  });

  it("puts every source in exactly one of the three, with every area picked", () => {
    // A new source in `sources.ts` lands somewhere, and never in two.
    const { local, national, police, all } = of(categoriesFor([...AREAS.keys()], []));
    expect(local!.length + national!.length + police!.length).toBe(NEWS_SOURCES.length);
    expect([...all!].sort()).toEqual(NEWS_SOURCES.map((s) => s.id).sort());
    for (const id of police!) expect(source(id)?.kind, id).toBe("police");
    for (const id of [...local!, ...national!]) expect(source(id)?.kind, id).toBeUndefined();
  });
});
