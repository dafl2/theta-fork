import type { NewsItem, NewsPrefs, NewsSource } from "@theta/api-client";

import type { ApiRequest, ApiResponse } from "../../dm/transport";

/**
 * The Nyheder tab in fixture mode (`EXPO_PUBLIC_DM_FIXTURES=1`): two outlets
 * and a police district, a few cards each, and the prefs a "Færre fra" saves
 * into. FIXTURE_ME has the experiment on (src/profile/fixtures.ts).
 */

const SOURCES: NewsSource[] = [
  { id: "dr", name: "DR Nyheder", kind: "press", coverage: "national", iconUrl: "https://www.dr.dk/favicon.ico" },
  { id: "tv2kosmopol", name: "TV 2 Kosmopol", kind: "press", coverage: "local", iconUrl: "https://www.tv2kosmopol.dk/favicon.ico" },
  { id: "politi-kbh", name: "Københavns Politi", kind: "police", coverage: "local", iconUrl: "https://politi.dk/favicon.ico" },
];

const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString();
const ITEMS: NewsItem[] = [
  { id: 1, sourceId: "dr", url: "https://www.dr.dk/nyheder/fixture-1", title: "Flere byhaver får plads i nye boligområder", summary: "Kommunerne vil give beboerne jord at dyrke, og flere foreninger står klar til at tage over.", imageUrl: "https://picsum.photos/seed/byhave/800/450", publishedAt: ago(25), updatedAt: null },
  { id: 2, sourceId: "tv2kosmopol", url: "https://www.tv2kosmopol.dk/fixture-2", title: "Cykelværksted på Nørrebro holder åbent hele vinteren", summary: "Frivillige reparerer gratis hver torsdag.", imageUrl: null, publishedAt: ago(70), updatedAt: null },
  { id: 3, sourceId: "politi-kbh", url: "https://politi.dk/fixture-3", title: "Færdselsuheld på Amagerbrogade, ingen alvorligt kvæstede", summary: null, imageUrl: null, publishedAt: ago(140), updatedAt: ago(30) },
  { id: 4, sourceId: "dr", url: "https://www.dr.dk/nyheder/fixture-4", title: "Nyt tilskud til lokale fællesskaber", summary: "Puljen åbner for ansøgninger i november.", imageUrl: "https://picsum.photos/seed/tilskud/800/450", publishedAt: ago(300), updatedAt: null },
];

let muted: string[] = [];
const prefs = (): NewsPrefs => {
  const live = SOURCES.filter((s) => !muted.includes(s.id));
  const ids = (keep: (s: NewsSource) => boolean) => live.filter(keep).map((s) => s.id);
  const national = ids((s) => s.coverage === "national");
  return {
    kommuner: [],
    mutedSourceIds: muted,
    chips: [
      { kind: "national", kommuner: [], sourceIds: national },
      { kind: "all", kommuner: [], sourceIds: ids(() => true) },
    ],
    // OSO-1119's four, still on the wire for the builds that read them; this tab reads the chips.
    categories: [
      { kind: "local", sourceIds: ids((s) => s.kind === "press" && s.coverage === "local") },
      { kind: "national", sourceIds: national },
      { kind: "police", sourceIds: ids((s) => s.kind === "police") },
      { kind: "all", sourceIds: ids(() => true) },
    ],
  };
};

const ok = (data: unknown, extra: object = {}): ApiResponse => ({ status: 200, body: { data, meta: {}, ...extra } });

export function handleNewsRequest({ method, path, query, body }: ApiRequest): ApiResponse | null {
  if (method === "GET" && path === "/news/sources") return ok(SOURCES);
  if (method === "GET" && path === "/news/prefs") return ok(prefs());
  if (method === "PUT" && path === "/news/prefs") {
    muted = (body as Pick<NewsPrefs, "mutedSourceIds">).mutedSourceIds;
    return ok(prefs());
  }
  if (method === "GET" && path === "/news") {
    const wanted = String(query?.sources ?? "").split(",");
    return ok(ITEMS.filter((i) => wanted.includes(i.sourceId)), { page: { nextCursor: null } });
  }
  return null;
}
