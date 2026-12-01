import { z } from "zod";
import { entityId, timestamp } from "./common.ts";
import { GroupSummarySchema, PRIVACY_LEVELS } from "./groups.ts";
import { SharedGroupsPreviewSchema, UserSummarySchema } from "./user.ts";

/**
 * Search — spec §2.13 #120/#121, ONE ranked list.
 *
 * The legacy body was `{ topics: [...], groups: [...] }` and
 * `next-app/lib/api/search.ts#searchAll` concatenated the two client-side with
 * its own ordering. Two buckets and a client-side flatten cannot be paged: the
 * server never knows where the reader got to. Here it is one array,
 * DISCRIMINATED BY `resultType`, with one rank and one cursor.
 *
 * A HIT IS A SMALL REPRESENTATION — AND STILL CARRIES NO `can` (OSO-499).
 * It used to be "a pointer, not a representation": an id, a human `title`, the
 * address and nothing else, so a result list was a column of labels with no
 * face, no context and nothing to tell two posts apart. Decided 2026-10-09
 * (spec theta-internal/plans/superpowers/specs/2026-10-09-invites-onboarding-search.md §1.3):
 * each arm now carries just enough to be RECOGNISED in one row —
 *
 *   post   its author (`UserSummary`, null when anonymous — the feed's rule),
 *          a highlighted SNIPPET of the passage that matched, and its group's
 *          cover;
 *   group  its cover and its member count;
 *   event  the group it belongs to.
 *
 * It still does NOT carry the resource's body, its counts (a group's member
 * count aside) or its attachments, and the reader still follows `permalink`
 * (or `GET /posts/{id}`, `GET /groups/{ref}`, `GET /events/{id}`) for the
 * thing itself, where that read applies the same predicate this search
 * applied.
 *
 * NO `can`, AND ITS ABSENCE IS STILL NOT AN OVERSIGHT: D11 attaches
 * capabilities to the representation the operation acts on, and NOTHING acts
 * on a search hit. A `can` block computed from a row this serializer never
 * fully loaded would be a second, weaker statement of a rule that already has
 * an owner — which is the exact drift D11 exists to prevent. `GroupStats`
 * (§2.3 #25) omits `can` for the same reason.
 *
 * THE SNIPPET IS TEXT PLUS RANGES, NEVER MARKUP. Postgres' `ts_headline` marks
 * the matched words; the server turns those marks into `highlights` over a
 * plain-text `text`, so no client ever injects HTML from a search answer — a
 * post body is member-written, and a `<b>` the client trusts is a `<script>`
 * somebody else wrote.
 *
 * `title` is never blank (DS1).
 * `posts.title` is NULL for almost every post — the old system generated UUIDs
 * as titles and this one stopped (Q1/C3) — so a search result list rendered
 * from it was a column of empty rows. A post hit's `title` is the author's
 * title when there is one and the first 80 characters of the body otherwise,
 * built by `excerptFromHtml` so the same post is labelled identically wherever
 * it is found. A post with a body of pure punctuation and no title gets
 * `Opslag {id}` rather than an empty string, for the same reason a person with
 * no name gets `Bruger {id}`: the server decides the fallback, once.
 *
 * WHAT THE VOCABULARY DROPS (DS14): `topics`, `category_id`, `category_slug`.
 * There are no topics and no categories; there are posts and groups.
 */

export const SEARCH_RESULT_TYPES = ["post", "group", "event", "user", "comment"] as const;

/**
 * The passage of a post body that matched, as plain text, with the matched
 * words as ranges into it. Offsets are UTF-16 code units — JavaScript string
 * indices, which is what both clients slice with. A "…" at either end marks
 * text cut away there.
 */
export const SearchSnippetSchema = z
  .object({
    text: z.string(),
    highlights: z.array(
      z.object({
        start: z.number().int().nonnegative(),
        /** Exclusive. */
        end: z.number().int().nonnegative(),
      }),
    ),
  })
  .meta({ id: "SearchSnippet" });

/**
 * A group's cover, its square at 192 px (OSO-1429), for the row's picture. Signed
 * exactly when the tier says so, like `Group.coverImageUrl`; null when the
 * group has none.
 */
const coverThumb = z.string().nullable();

const shared = {
  /** The address the reader follows. Relative, app-internal. */
  permalink: z.string(),
  /** When the thing was created — the only ordering context a hit carries. */
  createdAt: timestamp(),
};

export const SearchPostHitSchema = z
  .object({
    resultType: z.literal("post"),
    id: entityId("post"),
    /** The author's title, or the first 80 characters of the body. Never blank. */
    title: z.string(),
    /**
     * The author's own title, when they wrote one — null otherwise, which is
     * most posts. `title` cannot say which it is; a row draws this as its
     * heading over the snippet (OSO-499).
     */
    postTitle: z.string().nullable(),
    /** Which group it is in — a hit with no context is not a result. */
    group: GroupSummarySchema,
    /** That group's cover (OSO-499). */
    groupCoverImageUrl: coverThumb,
    /** Null for an anonymous post or a vanished author — the feed's rule. */
    author: UserSummarySchema.nullable(),
    /**
     * The matched passage, kept apart from `title` (OSO-499). Null when the
     * body has no text to show.
     */
    snippet: SearchSnippetSchema.nullable(),
    ...shared,
  })
  .meta({ id: "SearchPostHit" });

/**
 * A COMMENT WHOSE TEXT MATCHED (OSO-1583), only when `?types=` asks for
 * `comments`, like a person: a client that does not know this arm never asks.
 * It is found exactly where the post it sits under is found, ranks as a post
 * does, and is drawn as one: its author, its group, the passage that matched,
 * and which post it is a comment on.
 */
export const SearchCommentHitSchema = z
  .object({
    resultType: z.literal("comment"),
    id: entityId("post"),
    /** The first 80 characters of the comment; empty when it has no text. */
    title: z.string(),
    /**
     * The post it is a comment on, however deep in the thread: its id and the
     * start of its body, for "Kommentar til …". `excerpt` is null when the
     * post has no text (a picture alone). Never a post's title.
     */
    post: z.object({ id: entityId("post"), excerpt: z.string().nullable() }),
    /** The post's group. */
    group: GroupSummarySchema,
    groupCoverImageUrl: coverThumb,
    /** Null for an anonymous comment or a vanished author, as on a post hit. */
    author: UserSummarySchema.nullable(),
    /** The matched passage, or the comment's start with nothing marked; null when it has no text. */
    snippet: SearchSnippetSchema.nullable(),
    /** The post's address with `#kommentar-{id}`, which opens it at the comment. */
    ...shared,
  })
  .meta({ id: "SearchCommentHit" });

export const SearchGroupHitSchema = z
  .object({
    resultType: z.literal("group"),
    id: entityId("group"),
    title: z.string(),
    /** DEPRECATED (OSO-883): the id as a string — see `GroupSummary.slug`. */
    slug: z.string(),
    /**
     * A PRIVATE group is findable and a SKJULT one only by its own members
     * (Q5, OSO-932), so `secret_group` comes back only to them.
     */
    privacyLevel: z.enum(PRIVACY_LEVELS),
    coverImageUrl: coverThumb,
    /**
     * Active members, by the one rule every member count follows
     * (`Group.memberCount`). It tells two groups of the same name apart, and
     * says "this row is a group" without the reader decoding an icon.
     */
    memberCount: z.number().int().nonnegative(),
    ...shared,
  })
  .meta({ id: "SearchGroupHit" });

export const SearchEventHitSchema = z
  .object({
    resultType: z.literal("event"),
    id: entityId("event"),
    title: z.string(),
    startsAt: timestamp(),
    isPrivate: z.boolean(),
    /**
     * The group it belongs to — the first it was linked to that the viewer
     * may see named (`groupsForEvents`, the event page's own `groups[0]`).
     */
    group: GroupSummarySchema.nullable(),
    ...shared,
  })
  .meta({ id: "SearchEventHit" });

/**
 * A PERSON (OSO-1427), only when `?types=` asks for `users`: a client that
 * does not know this arm never asks, so it never gets one. Ranked into the
 * same list as the rest and paged by the same cursor; see `GET /search` for
 * who can be found and the order.
 */
export const SearchUserHitSchema = z
  .object({
    resultType: z.literal("user"),
    id: entityId("user"),
    /** Their name, as everywhere a person is named (`UserSummary.name`). */
    title: z.string(),
    user: UserSummarySchema,
    /**
     * The groups the two share, the recipient picker's (OSO-1232): the first
     * two in the viewer's own order and how many in all. Null when none.
     */
    sharedGroups: SharedGroupsPreviewSchema,
    /** Their profile, `/profil/{id}`. */
    permalink: z.string(),
  })
  .meta({ id: "SearchUserHit" });

export const SearchResultSchema = z
  .discriminatedUnion("resultType", [
    SearchPostHitSchema,
    SearchGroupHitSchema,
    SearchEventHitSchema,
    SearchUserHitSchema,
    SearchCommentHitSchema,
  ])
  .meta({ id: "SearchResult" });

export type SearchResult = z.infer<typeof SearchResultSchema>;
export type SearchSnippet = z.infer<typeof SearchSnippetSchema>;
