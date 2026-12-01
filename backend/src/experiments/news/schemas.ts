import { z } from "zod";
import { timestamp } from "../../schemas/common.ts";

/**
 * NYHEDSFEED, ON THE WIRE.
 *
 * A news item is NOT a `FeedEntry` and deliberately does not resemble one.
 * `GET /feed` returns one stream of posts on one id space — ruling O-23 — and
 * news lives in its own tab, over its own query, never in SQL beside posts and
 * never inside one collection. A shared `kind` discriminator here
 * would be the first step back towards the union O-23 removed.
 *
 * WHAT A CARD MAY SAY, AND NOTHING MORE: the headline, the deck, one image and
 * the outlet's name. No article body, no author, no category. That is the
 * usage this feature was scoped to — close to what any RSS reader shows — and
 * the schema is where it is easiest to keep honest.
 */
export const NewsItemSchema = z
  .strictObject({
    id: z.number().int(),
    /** The outlet, as an id from `sources.ts`. The client already
     *  has the names (`GET /news/sources`), so the card is labelled without a
     *  join and a source it does not recognise can simply be skipped. */
    sourceId: z.string(),
    /** The article. This is what gets pasted into a post when somebody shares
     *  it, and the only thing about the article Theta ever republishes in
     *  full. */
    url: z.string(),
    title: z.string(),
    summary: z.string().nullable(),
    /**
     * THE ARTICLE'S PICTURE, SERVED THROUGH US: `/api/v1/news/{id}/image`,
     * so the reader's device never contacts the publisher. Nothing is stored
     * beyond the proxy's memory cache, and a takedown is gone within the hour. Resolve it against the API's
     * origin. Null too when the outlet only offered its stand-in logo. Nullable and often null: three of the seven
     * feeds name no image at all, and the OpenGraph crawl that fills those in
     * does not always find one either. The card is built to look deliberate
     * without it rather than to reserve a grey box.
     */
    imageUrl: z.string().nullable(),
    /** When it was first published. */
    publishedAt: timestamp(),
    /**
     * A POLICE CASE THAT HAS BEEN UPDATED (OSO-1076): when the latest update
     * came, for the card's "Opdateret HH:MM". The case's updates are folded
     * into this one item, and the list orders it by this time rather than by
     * `publishedAt`. Null for everything never updated, which is every
     * article.
     */
    updatedAt: timestamp().nullable(),
  })
  .meta({ id: "NewsItem" });

export type NewsItem = z.infer<typeof NewsItemSchema>;

/**
 * One outlet the reader may turn on or off in the Nyheder tab's settings.
 *
 * The list is a const in the repo, so this endpoint is the client's only way
 * to learn what exists — which is what keeps the picker from hard-coding a
 * second copy of the source list that drifts from the one being polled.
 */
export const NewsSourceSchema = z
  .strictObject({
    id: z.string(),
    name: z.string(),
    /** `police`: a headline and a time, no deck or image, so a slim card. */
    kind: z.enum(["press", "police"]),
    /**
     * `local` sources serve a kommune's area (`areas.ts`) and stay 7 days in
     * `GET /news`, `national` 48 hours; police (`kind`) stay 30 days either way.
     */
    coverage: z.enum(["national", "local"]),
    /**
     * The outlet's icon, served from this origin (`GET /news/sources/{id}/icon`)
     * so the reader never contacts the outlet. A path, so resolve it against
     * the API's origin. Several are dark on transparent: draw them on a light tile.
     */
    iconUrl: z.string(),
  })
  .meta({ id: "NewsSource" });

/**
 * One chip over the Nyheder tab (OSO-1077), SUPERSEDED BY `NewsCategory`
 * (OSO-1119) and kept only for the apps installed before it. The client lists
 * them in this order and asks `GET /news?sources=<sourceIds joined by ",">`
 * for the one chosen. An empty `sourceIds` is `?sources=`, an empty page;
 * leaving `sources` out altogether would mean every source.
 */
export const NewsChipSchema = z
  .strictObject({
    /**
     * One local area, the national sources, or Alle. NEVER GROWS A VALUE: the
     * installed app knows these three, and the Contract check fails on a
     * fourth. `police` is `NewsCategory`'s.
     */
    kind: z.enum(["local", "national", "all"]),
    /**
     * The reader's kommuner this area covers, in their order (`kommune:<code>`
     * or `land:gl`): the client names the chip by joining their names with
     * its "og". Empty on the national chip and Alle.
     */
    kommuner: z.array(z.string()),
    /** The sources it shows, without the reader's muted ones. */
    sourceIds: z.array(z.string()),
  })
  .meta({ id: "NewsChip" });

/**
 * One of the four categories over the Nyheder tab (OSO-1119): Lokalt,
 * Landsdækkende, Politi, Alle. `categoriesFor` (`areas.ts`) says which sources
 * each holds. The client asks `GET /news?sources=<sourceIds joined by ",">`,
 * as it did for a chip.
 *
 * A NEW SCHEMA WITH ITS OWN ENUM rather than `police` added to `NewsChip.kind`:
 * a new value in a response enum the installed app already reads breaks its
 * types, and the Contract check says so.
 */
export const NewsCategorySchema = z
  .strictObject({
    kind: z.enum(["local", "national", "police", "all"]),
    /** The sources it shows, without the reader's muted ones; each once, in a stable order. */
    sourceIds: z.array(z.string()),
  })
  .meta({ id: "NewsCategory" });

/** A reader's news settings and the categories they make. */
export const NewsPrefsSchema = z
  .strictObject({
    /** Chosen locations, `kommune:<code>` (locations.json) or `land:gl` for Grønland. */
    kommuner: z.array(z.string()),
    /** Outlets switched off ("Færre fra X", or the settings). */
    mutedSourceIds: z.array(z.string()),
    chips: z
      .array(NewsChipSchema)
      .describe(
        "Superseded by `categories`. Still computed for the apps installed before " +
          "it, and removed once every installed app has the update.",
      ),
    categories: z
      .array(NewsCategorySchema)
      .describe(
        "Always four, in this order: `local`, `national`, `police`, `all`. Any of " +
          "them may have no `sourceIds`.",
      ),
  })
  .meta({ id: "NewsPrefs" });

/** The whole of both lists; unknown tokens and ids are dropped, not refused. */
export const NewsPrefsBodySchema = z
  .strictObject({
    kommuner: z.array(z.string().max(32)).max(100),
    mutedSourceIds: z.array(z.string().max(64)).max(200),
  })
  .meta({ id: "NewsPrefsBody" });
