/**
 * THE FEEDS WE POLL — the whole editorial policy of the news feed, as data.
 *
 * A CONST AND NOT A TABLE. Changing which media Theta ingests is a reviewed,
 * revertible code change rather than a row somebody edited in psql at some
 * point nobody can reconstruct. For a feature two people are testing that is
 * worth more than an admin screen, and it means there is exactly one place to
 * look when the feed shows something surprising.
 *
 * FRONT PAGES, UNFILTERED — and that is a decision, not an omission. These are
 * each outlet's "seneste nyt" feed, so sport, udland and Folketing procedure
 * arrive along with everything else. The narrower alternative (subscribing to
 * each outlet's climate/indland SECTION feeds, which several of them publish)
 * was considered and deliberately not taken: the point of the experiment is to
 * find out whether people share news at all, and pre-filtering to the subjects
 * we assume they want would answer a question we did not ask. If the testers
 * report it as noise, THAT is the finding, and the fix is an edit to this file.
 *
 * DR IS THE EXCEPTION, and not for editorial reasons: its front-page feed is
 * the "Seneste nyt" ticker, not articles — see its entry below.
 *
 * WHO IS MISSING, AND WHY. Berlingske and TV 2 (the national newsroom) are
 * both major outlets and neither publishes a discoverable RSS feed any more —
 * no `/rss`, and no `<link rel="alternate" type="application/rss+xml">` on
 * their front pages (checked 2026-09-02). There is no feed to poll, so they are
 * absent. They are not an oversight and adding a guessed URL would just log
 * 404s hourly. TV 2's eight REGIONAL stations do publish one, and are below.
 *
 * LOCAL SOURCES (OSO-1076): the police districts, DR's regional desks, TV 2's
 * regional stations and Greenland's two outlets. Which kommune each one covers
 * is `areas.ts`; a source no area names is national. Every one of them was
 * fetched and parsed on 2026-10-20.
 *
 * THE TABLOIDS ARE IN. Ekstra Bladet and B.T. are major Danish media by any
 * reading of "major", and leaving them out would be exactly the editorial
 * filtering the front-page decision rejects. A reader who does not want them
 * turns them off in the Nyheder tab's settings; that control is per-source, which is
 * the granularity this list is built at.
 *
 * EVERY URL HERE WAS FETCHED AND PARSED BEFORE IT WAS COMMITTED. A feed that
 * 404s or answers HTML is not a subtle failure — it is silence, hourly, in a
 * job nobody watches.
 */
export interface NewsSource {
  /**
   * Stable identity, stored in `news_items.source_id` and sent to the client
   * so the media picker can name it. NEVER reuse an id for a different outlet:
   * a reader who turned `dr` off has that decision stored (`news_prefs`),
   * keyed on this string.
   */
  readonly id: string;
  /** What the card and the picker call it. */
  readonly name: string;
  /**
   * One or more feeds, all stored under this one id. An article that appears
   * in two of them is stored once: the guid is the feed's identity for the
   * article, and `news_items_source_id_guid_key` lets the second copy bounce.
   */
  readonly feedUrls: readonly string[];
  /**
   * `police` for Politi Update (Via Ritzau): a headline and a link, no deck,
   * no image, and one case's updates arriving as items of their own. The
   * ingest collapses those (`ingest.ts`) and the card renders slim. Absent is
   * an ordinary news outlet.
   */
  readonly kind?: "police";
  /**
   * The outlet's own icon, from its own site, shown beside its name on every
   * card (loaded by the reader's browser or app, like the article images).
   * PNG where the site has one; `.ico` where it has nothing else (police,
   * TV2 Fyn, KNR), which browsers and the app's image loader both draw. Each
   * was fetched and looked at on 2026-10-21. Several are dark on transparent,
   * so the clients set them on a white tile.
   */
  readonly iconUrl: string;
}

/**
 * POLITI UPDATE — every district's short messages, by Ritzau publisher id. The
 * ids are Ritzau's; the names are each feed's own `<channel><title>`.
 */
const POLICE: readonly NewsSource[] = (
  [
    ["politi-bornholm", "Bornholms Politi", 90799],
    ["politi-fyn", "Fyns Politi", 90797],
    ["politi-koebenhavn", "Københavns Politi", 90685],
    ["politi-vestegn", "Københavns Vestegns Politi", 90718],
    ["politi-midtvestjylland", "Midt- og Vestjyllands Politi", 90687],
    ["politi-midtvestsjaelland", "Midt- og Vestsjællands Politi", 13562881],
    ["politi-nordjylland", "Nordjyllands Politi", 13562880],
    ["politi-nordsjaelland", "Nordsjællands Politi", 90719],
    ["politi-sydsoenderjylland", "Syd- og Sønderjyllands Politi", 90686],
    ["politi-sydoestjylland", "Sydøstjyllands Politi", 90720],
    ["politi-sydsjaelland", "Sydsjællands og Lolland-Falsters Politi", 90594],
    ["politi-oestjylland", "Østjyllands Politi", 90721],
    ["politi-groenland", "Grønlands Politi", 13562883],
    // The two national units: no kommune names them, so they are national
    // (on the superseded national chip), and in the Politi category with the districts.
    ["rigspolitiet", "Rigspolitiet", 90752],
    ["nsk", "NSK", 13562884],
  ] as const
).map(([id, name, publisherId]) => ({
  id,
  name,
  kind: "police" as const,
  feedUrls: [`https://via.ritzau.dk/rss/short-messages/latest?publisherId=${publisherId}`],
  iconUrl: "https://politi.dk/Assets/favicons/favicon.ico",
}));

const DR_ICON = "https://www.dr.dk/apple-touch-icon.png";

/** DR's regional desks. The names are DR's own (`<channel><title>`). */
const DR_REGIONAL: readonly NewsSource[] = (
  [
    ["kbh", "København"],
    ["bornholm", "Bornholm"],
    ["syd", "Syd- og Sønderjylland"],
    ["fyn", "Fyn"],
    ["vest", "Midt- og Vestjylland"],
    ["nord", "Nordjylland"],
    ["trekanten", "Trekantområdet"],
    ["sjaelland", "Sjælland"],
    ["oestjylland", "Østjylland"],
  ] as const
).map(([slug, region]) => ({
  id: `dr-${slug}`,
  name: `DR ${region}`,
  feedUrls: [`https://www.dr.dk/nyheder/service/feeds/regionale/${slug}`],
  iconUrl: DR_ICON,
}));

/**
 * TV 2's eight regional stations, each at `/rss`. Their `<pubDate>` has a
 * TWO-DIGIT year (`Tue, 20 Oct 26 13:29:00 +0200`); `new Date` reads that as
 * 2026, and `test/experiments/news/feed.test.ts` holds it to that.
 */
const TV2_REGIONAL: readonly NewsSource[] = (
  [
    // The icon's path on the station's site: they differ, and a wrong one answers 406.
    ["tv2nord", "TV2 Nord", "apple-touch-icon.png"],
    ["tvmidtvest", "TV Midtvest", "apple-touch-icon.png"],
    ["tv2ostjylland", "TV2 Østjylland", "apple-touch-icon.png"],
    ["tvsyd", "TV Syd", "apple-touch-icon-180x180.png"],
    ["tv2fyn", "TV2 Fyn", "favicon.ico"],
    ["tv2kosmopol", "TV2 Kosmopol", "apple-touch-icon-180x180.png"],
    ["tv2east", "TV2 East", "apple-touch-icon.png"],
    ["tv2bornholm", "TV2 Bornholm", "apple-touch-icon.png"],
  ] as const
).map(([host, name, icon]) => ({
  id: host,
  name,
  feedUrls: [`https://www.${host}.dk/rss`],
  iconUrl: `https://www.${host}.dk/${icon}`,
}));

export const NEWS_SOURCES: readonly NewsSource[] = [
  {
    id: "dr",
    name: "DR Nyheder",
    // SECTION FEEDS, NOT `allenyheder`. That one is the "Seneste nyt" ticker:
    // measured 2026-09-25, 19 of its 20 links were `/nyheder/seneste/…`, which
    // all serve the same ticker page, so every card got the ticker's generic
    // globe banner as its image and a line of ticker text as its story. These
    // three link to real articles and carry a description and a
    // `media:content` image in the feed itself.
    feedUrls: [
      "https://www.dr.dk/nyheder/service/feeds/indland",
      "https://www.dr.dk/nyheder/service/feeds/udland",
      "https://www.dr.dk/nyheder/service/feeds/politik",
    ],
    iconUrl: DR_ICON,
  },
  {
    id: "politiken",
    name: "Politiken",
    feedUrls: ["https://politiken.dk/rss/senestenyt.rss"],
    iconUrl: "https://politiken.dk/assets/icons/favicons/favicon-96x96.png",
  },
  {
    id: "jyllands-posten",
    name: "Jyllands-Posten",
    // Found by autodiscovery on jyllands-posten.dk; the paths under the main
    // domain answer HTML. `feeds.jp.dk` is where the real feeds live.
    feedUrls: ["https://feeds.jp.dk/jp/seneste"],
    iconUrl: "https://jyllands-posten.dk/static/jyllands-posten.dk/favicon/apple-touch-icon.png",
  },
  {
    id: "information",
    name: "Information",
    feedUrls: ["https://www.information.dk/feed"],
    iconUrl: "https://www.information.dk/themes/custom/information/favicons/apple-touch-icon.png",
  },
  {
    id: "altinget",
    name: "Altinget",
    feedUrls: ["https://www.altinget.dk/rss"],
    iconUrl: "https://www.altinget.dk/altinget_icons/apple-touch-icon.png",
  },
  {
    id: "ekstra-bladet",
    name: "Ekstra Bladet",
    // Its `media:thumbnail` carries a literal `{representation}` placeholder
    // in the path, which is not a fetchable address. `parseFeed` drops any
    // candidate image containing a brace for exactly this reason.
    feedUrls: ["https://ekstrabladet.dk/rssfeed/all/"],
    iconUrl: "https://ekstrabladet.dk/assets/img/icons/apple-touch-icon-120x120.png",
  },
  {
    id: "bt",
    name: "B.T.",
    feedUrls: ["https://www.bt.dk/bt/seneste/rss"],
    iconUrl: "https://www.bt.dk/brands/bt/icon-192x192.png",
  },
  ...POLICE,
  ...DR_REGIONAL,
  ...TV2_REGIONAL,
  // GRØNLAND. KNR's Danish feed dates in Danish (`tir, 20 okt 2026 …`), which
  // `parseFeed` reads; it names no image, so the article page is fetched for
  // one. Sermitsiaq.AG is a Labrador CMS site: no `/rss`, the front page as
  // RSS is this `lab_viewport` address.
  {
    id: "knr",
    name: "KNR",
    feedUrls: ["https://knr.gl/da/rss"],
    iconUrl: "https://knr.gl/themes/custom/pco_theme/favicon.ico?v=1",
  },
  {
    id: "sermitsiaq",
    name: "Sermitsiaq.AG",
    feedUrls: ["https://www.sermitsiaq.ag/index?lab_viewport=rss"],
    iconUrl: "https://www.sermitsiaq.ag/view-resources/dachser2/public/sermitsiaq/1-apple-touch-icon.png",
  },
];

export function findNewsSource(id: string): NewsSource | undefined {
  return NEWS_SOURCES.find((s) => s.id === id);
}

/**
 * THE OUTLETS' STAND-IN PICTURES (OSO-1125): what a feed or an article page
 * names when the story has no photo of its own, usually the outlet's logo on
 * its brand colour. A card with that is a card with a big logo, so it gets no
 * picture at all instead.
 *
 * A LIST, NOT A RULE. Each outlet reuses one fixed address, so the list is
 * short and certain. Matching names like "default" or "logo" would also hide
 * KNR's real photos (all under `/sites/default/files/`). Counting how often an
 * address repeats would hide a real BT photo reused across a dozen articles.
 * Taken from `news_items` 2026-10-22; compared without the query string,
 * which DR varies by crop. An outlet that changes its stand-in shows its logo
 * again until the new address is added here.
 */
const PLACEHOLDER_IMAGES = new Set([
  "https://www.bt.dk/brands/bt/share.jpg",
  "https://ekstrabladet.dk/assets/img/icons/eblogo_1024.png",
  "https://asset.dr.dk/drdk/umbraco-images/oujpen2a/317.png",
  "https://jyllands-posten.dk/static/fallback_images/Fallback_Jyllands-Posten.png",
  "https://www.tvmidtvest.dk/images/tvmv-some-fallback.png",
  "https://www.tv2east.dk/img/default.jpg",
  "https://www.tv2kosmopol.dk/images/fallback-image.png",
  "https://www.tvsyd.dk/img/tvsyd_defaultv2.jpg",
  "https://www.tv2nord.dk/img/tv2nord_default.jpg",
  "https://www.tv2fyn.dk/img/img/tv2fyn_default.jpg",
  "https://www.tv2bornholm.dk/img/tv2b-fallback.png",
]);

export function isPlaceholderImage(url: string): boolean {
  try {
    const { origin, pathname } = new URL(url);
    return PLACEHOLDER_IMAGES.has(origin + pathname);
  } catch {
    return false;
  }
}
