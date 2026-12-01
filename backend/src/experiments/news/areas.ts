import type { DataContext } from "../../data/context.ts";
import { newsRepo, usersRepo } from "../../data/index.ts";
import { POSTNUMRE } from "./postnumre.ts";
import { NEWS_SOURCES } from "./sources.ts";

/**
 * WHERE A READER LIVES, AND WHICH LOCAL SOURCES THAT BRINGS (OSO-1076).
 *
 * A reader picks kommuner ("Mine kommuner"); each one brings its police
 * district, its DR regional desk and its TV 2 station. Local is the whole AREA
 * those three cover, not the kommune: there is no kommune-precise news here.
 *
 * Keyed by the kommune code of `next-app/lib/data/locations.json` (the token
 * is `kommune:<code>`, as `user_profiles.base_location` stores it), with the
 * name beside it for the reader of this file. `test/experiments/news/areas.test.ts`
 * holds the table to every kommune in that file, by code and by name.
 *
 * POLICE is exact: da.wikipedia "Politikredse i Danmark". Christiansø (in the
 * dataset, though not a kommune) is Bornholm throughout.
 *
 * DR AND TV 2 ARE APPROXIMATE. Neither publishes a kommune list.
 *  - DR's regional feeds name their regions after the police districts
 *    ("Syd- og Sønderjylland", "Midt- og Vestjylland"), so each follows its
 *    district, except: Sjælland is both Sjælland districts, København is the
 *    three capital districts, and Trekantområdet is Sydøstjylland without
 *    Skanderborg (to Østjylland) and with Middelfart.
 *  - TV 2 is each station's own kommune pages, linked from its front page
 *    (fetched 2026-10-20); the three stations that link none (Nord, Kosmopol,
 *    Bornholm) get the rest of their part of the country. A kommune two
 *    stations both link (Silkeborg, Favrskov, Vesthimmerland, Horsens) goes
 *    with the one its police district matches. Greve, Køge, Lejre, Roskilde
 *    and Solrød are TV2 Kosmopol because TV2 East does not list them.
 * A reader who disagrees mutes the source; the fix for a wrong row is this file.
 */
type Kommune = readonly [navn: string, politi: string, dr: string, tv2: string];

export const KOMMUNER: Readonly<Record<string, Kommune>> = {
  "0101": ["København", "politi-koebenhavn", "dr-kbh", "tv2kosmopol"],
  "0147": ["Frederiksberg", "politi-koebenhavn", "dr-kbh", "tv2kosmopol"],
  "0151": ["Ballerup", "politi-vestegn", "dr-kbh", "tv2kosmopol"],
  "0153": ["Brøndby", "politi-vestegn", "dr-kbh", "tv2kosmopol"],
  "0155": ["Dragør", "politi-koebenhavn", "dr-kbh", "tv2kosmopol"],
  "0157": ["Gentofte", "politi-nordsjaelland", "dr-kbh", "tv2kosmopol"],
  "0159": ["Gladsaxe", "politi-vestegn", "dr-kbh", "tv2kosmopol"],
  "0161": ["Glostrup", "politi-vestegn", "dr-kbh", "tv2kosmopol"],
  "0163": ["Herlev", "politi-vestegn", "dr-kbh", "tv2kosmopol"],
  "0165": ["Albertslund", "politi-vestegn", "dr-kbh", "tv2kosmopol"],
  "0167": ["Hvidovre", "politi-vestegn", "dr-kbh", "tv2kosmopol"],
  "0169": ["Høje-Taastrup", "politi-vestegn", "dr-kbh", "tv2kosmopol"],
  "0173": ["Lyngby-Taarbæk", "politi-nordsjaelland", "dr-kbh", "tv2kosmopol"],
  "0175": ["Rødovre", "politi-vestegn", "dr-kbh", "tv2kosmopol"],
  "0183": ["Ishøj", "politi-vestegn", "dr-kbh", "tv2kosmopol"],
  "0185": ["Tårnby", "politi-koebenhavn", "dr-kbh", "tv2kosmopol"],
  "0187": ["Vallensbæk", "politi-vestegn", "dr-kbh", "tv2kosmopol"],
  "0190": ["Furesø", "politi-nordsjaelland", "dr-kbh", "tv2kosmopol"],
  "0201": ["Allerød", "politi-nordsjaelland", "dr-kbh", "tv2kosmopol"],
  "0210": ["Fredensborg", "politi-nordsjaelland", "dr-kbh", "tv2kosmopol"],
  "0217": ["Helsingør", "politi-nordsjaelland", "dr-kbh", "tv2kosmopol"],
  "0219": ["Hillerød", "politi-nordsjaelland", "dr-kbh", "tv2kosmopol"],
  "0223": ["Hørsholm", "politi-nordsjaelland", "dr-kbh", "tv2kosmopol"],
  "0230": ["Rudersdal", "politi-nordsjaelland", "dr-kbh", "tv2kosmopol"],
  "0240": ["Egedal", "politi-nordsjaelland", "dr-kbh", "tv2kosmopol"],
  "0250": ["Frederikssund", "politi-nordsjaelland", "dr-kbh", "tv2kosmopol"],
  "0253": ["Greve", "politi-midtvestsjaelland", "dr-sjaelland", "tv2kosmopol"],
  "0259": ["Køge", "politi-midtvestsjaelland", "dr-sjaelland", "tv2kosmopol"],
  "0260": ["Halsnæs", "politi-nordsjaelland", "dr-kbh", "tv2kosmopol"],
  "0265": ["Roskilde", "politi-midtvestsjaelland", "dr-sjaelland", "tv2kosmopol"],
  "0269": ["Solrød", "politi-midtvestsjaelland", "dr-sjaelland", "tv2kosmopol"],
  "0270": ["Gribskov", "politi-nordsjaelland", "dr-kbh", "tv2kosmopol"],
  "0306": ["Odsherred", "politi-midtvestsjaelland", "dr-sjaelland", "tv2east"],
  "0316": ["Holbæk", "politi-midtvestsjaelland", "dr-sjaelland", "tv2east"],
  "0320": ["Faxe", "politi-sydsjaelland", "dr-sjaelland", "tv2east"],
  "0326": ["Kalundborg", "politi-midtvestsjaelland", "dr-sjaelland", "tv2east"],
  "0329": ["Ringsted", "politi-midtvestsjaelland", "dr-sjaelland", "tv2east"],
  "0330": ["Slagelse", "politi-sydsjaelland", "dr-sjaelland", "tv2east"],
  "0336": ["Stevns", "politi-midtvestsjaelland", "dr-sjaelland", "tv2east"],
  "0340": ["Sorø", "politi-sydsjaelland", "dr-sjaelland", "tv2east"],
  "0350": ["Lejre", "politi-midtvestsjaelland", "dr-sjaelland", "tv2kosmopol"],
  "0360": ["Lolland", "politi-sydsjaelland", "dr-sjaelland", "tv2east"],
  "0370": ["Næstved", "politi-sydsjaelland", "dr-sjaelland", "tv2east"],
  "0376": ["Guldborgsund", "politi-sydsjaelland", "dr-sjaelland", "tv2east"],
  "0390": ["Vordingborg", "politi-sydsjaelland", "dr-sjaelland", "tv2east"],
  "0400": ["Bornholm", "politi-bornholm", "dr-bornholm", "tv2bornholm"],
  "0410": ["Middelfart", "politi-fyn", "dr-trekanten", "tv2fyn"],
  "0411": ["Christiansø", "politi-bornholm", "dr-bornholm", "tv2bornholm"],
  "0420": ["Assens", "politi-fyn", "dr-fyn", "tv2fyn"],
  "0430": ["Faaborg-Midtfyn", "politi-fyn", "dr-fyn", "tv2fyn"],
  "0440": ["Kerteminde", "politi-fyn", "dr-fyn", "tv2fyn"],
  "0450": ["Nyborg", "politi-fyn", "dr-fyn", "tv2fyn"],
  "0461": ["Odense", "politi-fyn", "dr-fyn", "tv2fyn"],
  "0479": ["Svendborg", "politi-fyn", "dr-fyn", "tv2fyn"],
  "0480": ["Nordfyns", "politi-fyn", "dr-fyn", "tv2fyn"],
  "0482": ["Langeland", "politi-fyn", "dr-fyn", "tv2fyn"],
  "0492": ["Ærø", "politi-fyn", "dr-fyn", "tv2fyn"],
  "0510": ["Haderslev", "politi-sydsoenderjylland", "dr-syd", "tvsyd"],
  "0530": ["Billund", "politi-sydoestjylland", "dr-trekanten", "tvsyd"],
  "0540": ["Sønderborg", "politi-sydsoenderjylland", "dr-syd", "tvsyd"],
  "0550": ["Tønder", "politi-sydsoenderjylland", "dr-syd", "tvsyd"],
  "0561": ["Esbjerg", "politi-sydsoenderjylland", "dr-syd", "tvsyd"],
  "0563": ["Fanø", "politi-sydsoenderjylland", "dr-syd", "tvsyd"],
  "0573": ["Varde", "politi-sydsoenderjylland", "dr-syd", "tvsyd"],
  "0575": ["Vejen", "politi-sydsoenderjylland", "dr-syd", "tvsyd"],
  "0580": ["Aabenraa", "politi-sydsoenderjylland", "dr-syd", "tvsyd"],
  "0607": ["Fredericia", "politi-sydoestjylland", "dr-trekanten", "tvsyd"],
  "0615": ["Horsens", "politi-sydoestjylland", "dr-trekanten", "tvsyd"],
  "0621": ["Kolding", "politi-sydoestjylland", "dr-trekanten", "tvsyd"],
  "0630": ["Vejle", "politi-sydoestjylland", "dr-trekanten", "tvsyd"],
  "0657": ["Herning", "politi-midtvestjylland", "dr-vest", "tvmidtvest"],
  "0661": ["Holstebro", "politi-midtvestjylland", "dr-vest", "tvmidtvest"],
  "0665": ["Lemvig", "politi-midtvestjylland", "dr-vest", "tvmidtvest"],
  "0671": ["Struer", "politi-midtvestjylland", "dr-vest", "tvmidtvest"],
  "0706": ["Syddjurs", "politi-oestjylland", "dr-oestjylland", "tv2ostjylland"],
  "0707": ["Norddjurs", "politi-oestjylland", "dr-oestjylland", "tv2ostjylland"],
  "0710": ["Favrskov", "politi-oestjylland", "dr-oestjylland", "tv2ostjylland"],
  "0727": ["Odder", "politi-oestjylland", "dr-oestjylland", "tv2ostjylland"],
  "0730": ["Randers", "politi-oestjylland", "dr-oestjylland", "tv2ostjylland"],
  "0740": ["Silkeborg", "politi-midtvestjylland", "dr-vest", "tvmidtvest"],
  "0741": ["Samsø", "politi-oestjylland", "dr-oestjylland", "tv2ostjylland"],
  "0746": ["Skanderborg", "politi-sydoestjylland", "dr-oestjylland", "tv2ostjylland"],
  "0751": ["Aarhus", "politi-oestjylland", "dr-oestjylland", "tv2ostjylland"],
  "0756": ["Ikast-Brande", "politi-midtvestjylland", "dr-vest", "tvmidtvest"],
  "0760": ["Ringkøbing-Skjern", "politi-midtvestjylland", "dr-vest", "tvmidtvest"],
  "0766": ["Hedensted", "politi-sydoestjylland", "dr-trekanten", "tvsyd"],
  "0773": ["Morsø", "politi-midtvestjylland", "dr-vest", "tvmidtvest"],
  "0779": ["Skive", "politi-midtvestjylland", "dr-vest", "tvmidtvest"],
  "0787": ["Thisted", "politi-midtvestjylland", "dr-vest", "tvmidtvest"],
  "0791": ["Viborg", "politi-midtvestjylland", "dr-vest", "tvmidtvest"],
  "0810": ["Brønderslev", "politi-nordjylland", "dr-nord", "tv2nord"],
  "0813": ["Frederikshavn", "politi-nordjylland", "dr-nord", "tv2nord"],
  "0820": ["Vesthimmerlands", "politi-nordjylland", "dr-nord", "tv2nord"],
  "0825": ["Læsø", "politi-nordjylland", "dr-nord", "tv2nord"],
  "0840": ["Rebild", "politi-nordjylland", "dr-nord", "tv2nord"],
  "0846": ["Mariagerfjord", "politi-nordjylland", "dr-nord", "tv2nord"],
  "0849": ["Jammerbugt", "politi-nordjylland", "dr-nord", "tv2nord"],
  "0851": ["Aalborg", "politi-nordjylland", "dr-nord", "tv2nord"],
  "0860": ["Hjørring", "politi-nordjylland", "dr-nord", "tv2nord"],
};

/**
 * GRØNLAND, the one location outside the dataset: Grønlands Politi and the
 * two Greenlandic outlets. `land:gl` because it fits the `base_location`
 * format (`^(land|region|kommune|postnummer):[a-z0-9]+$`) beside `land:dk`.
 */
export const GRONLAND = "land:gl";

/** Every location a reader can choose, and the local sources it brings. */
export const AREAS: ReadonlyMap<string, readonly string[]> = new Map([
  ...Object.entries(KOMMUNER).map(
    ([code, [, ...sources]]) => [`kommune:${code}`, sources] as const,
  ),
  [GRONLAND, ["politi-groenland", "knr", "sermitsiaq"]],
]);

/**
 * A source some area names is local (a 7-day window); every other one is
 * national (48 hours). Police are the exception to both: 30 days, local or not
 * (`routes.ts`).
 */
export const LOCAL_SOURCE_IDS: ReadonlySet<string> = new Set([...AREAS.values()].flat());

export const NATIONAL_SOURCE_IDS: readonly string[] = NEWS_SOURCES.map((s) => s.id).filter(
  (id) => !LOCAL_SOURCE_IDS.has(id),
);

/** Every police source by its `kind`: the districts, Grønlands Politi, Rigspolitiet and NSK. */
export const POLICE_SOURCE_IDS: ReadonlySet<string> = new Set(
  NEWS_SOURCES.filter((s) => s.kind === "police").map((s) => s.id),
);

/**
 * The kommuner a profile's `base_location` suggests: a kommune as itself, a
 * postnummer as the kommune `POSTNUMRE` puts it in (an approximation, see
 * there; fine for a prefill the reader can change), a region or the whole
 * country as nothing.
 */
export function suggestedKommuner(baseLocation: string | null): string[] {
  if (!baseLocation) return [];
  if (AREAS.has(baseLocation)) return [baseLocation];
  const code = baseLocation.startsWith("postnummer:")
    ? POSTNUMRE[baseLocation.slice("postnummer:".length)]
    : undefined;
  return code ? [`kommune:${code}`] : [];
}

/**
 * ON THE FIRST OPT-IN, the prefs start from the profile. Only when there are
 * none yet: from then on they are the reader's own, and a later change of
 * `base_location` does not move them.
 */
export async function prefillNewsPrefs(ctx: DataContext, userId: number): Promise<void> {
  const profile = await usersRepo.findUserProfileById(ctx, userId);
  await newsRepo.savePrefs(
    ctx,
    userId,
    { kommuner: suggestedKommuner(profile?.baseLocation ?? null), mutedSourceIds: [] },
    { overwrite: false },
  );
}

export interface NewsChip {
  kind: "local" | "national" | "all";
  kommuner: string[];
  sourceIds: string[];
}

/**
 * THE CHIPS OVER THE NYHEDER TAB, SUPERSEDED BY `categoriesFor` (OSO-1119):
 * one per distinct local area, then the national sources (the installed app's
 * "Danmark"), then Alle. Still computed, because the apps installed before the
 * categories read it; it goes once every installed app has the update.
 *
 * Kommuner whose three sources are the SAME merge into one chip (Herning and
 * Silkeborg are one area, so one chip, which the client names "Herning og
 * Silkeborg"). Merged on the area BEFORE muting, so muting an outlet never
 * splits or joins chips; a local chip with every source muted is dropped.
 * The national chip and Alle are always there and may be empty, which
 * `/news?sources=` answers with an empty page.
 */
export function chipsFor(kommuner: readonly string[], muted: readonly string[]): NewsChip[] {
  const unmuted = (ids: readonly string[]) => ids.filter((id) => !muted.includes(id));

  const areas = new Map<string, { kommuner: string[]; sources: readonly string[] }>();
  for (const token of kommuner) {
    const sources = AREAS.get(token);
    if (!sources) continue;
    const key = [...sources].sort().join(",");
    const area = areas.get(key);
    if (area) area.kommuner.push(token);
    else areas.set(key, { kommuner: [token], sources });
  }

  const local: NewsChip[] = [...areas.values()]
    .map((a) => ({ kind: "local" as const, kommuner: a.kommuner, sourceIds: unmuted(a.sources) }))
    .filter((c) => c.sourceIds.length > 0);
  const national = unmuted(NATIONAL_SOURCE_IDS);

  return [
    ...local,
    { kind: "national", kommuner: [], sourceIds: national },
    {
      kind: "all",
      kommuner: [],
      sourceIds: [...new Set([...local.flatMap((c) => c.sourceIds), ...national])],
    },
  ];
}

export interface NewsCategory {
  kind: "local" | "national" | "police" | "all";
  sourceIds: string[];
}

/**
 * THE FOUR CATEGORIES OVER THE NYHEDER TAB (OSO-1119), which replace the chips:
 * always all four, in this order.
 *
 *  - `local` (Lokalt): the local PRESS of every kommune the reader picked,
 *    their DR desk and TV 2 station (KNR and Sermitsiaq for Grønland).
 *  - `national` (Landsdækkende): the national press, and no police.
 *  - `police` (Politi): every picked kommune's police district, then
 *    Rigspolitiet and NSK. Those two are national units no kommune names, and
 *    they are police, so they are here and not under `national`.
 *  - `all` (Alle): the three together.
 *
 * Police or press is the source's `kind`, not its coverage. Each list is
 * without the muted, in the order of the reader's kommuner and then each
 * area's own, with no id twice (two kommuner of one area name its sources
 * once). The three are disjoint, so `all` is just them end to end. A category
 * may be empty; the client says why (no kommune, all muted, nothing yet), and
 * `/news?sources=` answers it with an empty page.
 */
export function categoriesFor(
  kommuner: readonly string[],
  muted: readonly string[],
): NewsCategory[] {
  const keep = (ids: readonly string[]) => [...new Set(ids)].filter((id) => !muted.includes(id));
  const area = kommuner.flatMap((token) => AREAS.get(token) ?? []);

  const local = keep(area.filter((id) => !POLICE_SOURCE_IDS.has(id)));
  const national = keep(NATIONAL_SOURCE_IDS.filter((id) => !POLICE_SOURCE_IDS.has(id)));
  const police = keep([
    ...area.filter((id) => POLICE_SOURCE_IDS.has(id)),
    ...NATIONAL_SOURCE_IDS.filter((id) => POLICE_SOURCE_IDS.has(id)),
  ]);

  return [
    { kind: "local", sourceIds: local },
    { kind: "national", sourceIds: national },
    { kind: "police", sourceIds: police },
    { kind: "all", sourceIds: [...local, ...national, ...police] },
  ];
}
