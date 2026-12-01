import { z } from "zod";
import { UserSummarySchema } from "./user.ts";

/**
 * A resolved preview of a link that points back into Theta.
 *
 * TWO KINDS, ONE ENDPOINT, FOR DIFFERENT REASONS. An external link is here so
 * that Expo has something to call — it has no Next.js route, which is exactly
 * the reason §2.9 gave for moving unfurling into the API. An internal link is
 * here because it CANNOT be resolved client-side: a link to a group, a post or an event reveals the
 * target's name, excerpt and image, and whether the person holding the link may
 * see any of that depends on who they are. Resolving it in the browser would
 * mean deciding access in the one place that cannot enforce it.
 *
 * The consequence, stated plainly: a preview here is rendered UNDER THE
 * VIEWER'S OWN VISIBILITY. A link to a secret group pasted into a public group
 * shows a card to the members who can see it and a bare link to everyone else,
 * and neither is told which of the two they got.
 */

const Base = { url: z.string() };

export const GroupPreviewSchema = z.strictObject({
  ...Base,
  kind: z.literal("group"),
  id: z.number().int(),
  /** DEPRECATED (OSO-883): the id as a string — see `GroupSummary.slug`. */
  slug: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  privacyLevel: z.string(),
  memberCount: z.number().int().nullable(),
  imageUrl: z.string().nullable(),
}).meta({ id: "GroupLinkPreview" });

export const PostPreviewSchema = z.strictObject({
  ...Base,
  kind: z.literal("post"),
  id: z.number().int(),
  excerpt: z.string(),
  /** OSO-760. `null` for an anonymous post or a deleted author, and then `authorName` is "". */
  author: UserSummarySchema.nullable(),
  authorName: z.string(),
  /**
   * OSO-929. `author: null` is both an anonymous post and a deleted author;
   * this tells them apart, so the card can say "Anonym" like the feed does.
   */
  isAnonymous: z.boolean(),
  groupName: z.string().nullable(),
  groupSlug: z.string().nullable(),
  imageUrl: z.string().nullable(),
  createdAt: z.string(),
  /**
   * OSO-931 — the author made it public in a private or Skjult group (the
   * feed card's `isPublic`, in effect), so the card wears the same
   * "Offentligt" badge the post does.
   */
  isPublic: z.boolean(),
}).meta({ id: "PostLinkPreview" });

export const EventPreviewSchema = z.strictObject({
  ...Base,
  kind: z.literal("event"),
  id: z.number().int(),
  title: z.string(),
  startsAt: z.string(),
  location: z.string().nullable(),
  imageUrl: z.string().nullable(),
}).meta({ id: "EventLinkPreview" });

/**
 * AN OPEN INVITATION LINK, WHICH IS NOT THE GROUP IT LEADS TO.
 *
 * Pasted into the app it used to fall through to the external crawler, which
 * fetched the landing page and read the SITE-WIDE OpenGraph tags off it — so
 * every invitation card in every conversation read "Theta / Find dit
 * fællesskab" and named neither the group nor the invitation (OSO-456).
 *
 * THE GROUP NAME IS ALL IT CARRIES, and that is not a narrowing for tidiness.
 * `GET /invite-links/token/{token}` is PUBLIC and answers the name and slug and
 * nothing else — no privacy level, no member count — precisely because the
 * token may be held by a stranger and the group may be secret. This card is
 * resolved from that same token, so it must not be able to say more than the
 * token already does. A `GroupLinkPreview` here would be exactly that mistake.
 *
 * NO `imageUrl`, for the same reason: a private group's cover is not something
 * the token discloses. The card falls back to the site image, which is what the
 * reported screenshot was already showing.
 */
export const InvitePreviewSchema = z
  .strictObject({
    ...Base,
    kind: z.literal("invite"),
    /**
     * WHERE THE CARD LINKS, as a path this server built — never the address
     * that was pasted. `url` is echoed here as it is on every other kind and
     * is not something to follow: `parseInternalTarget` matches on the
     * PATHNAME and ignores the host, so `https://phish.example/invitationer/
     * link/<a real token>` resolves, and a card that followed `url` would put
     * a first-party "Du er inviteret til …" headline on somebody else's site.
     */
    path: z.string(),
    groupName: z.string(),
  })
  .meta({ id: "InviteLinkPreview" });

/**
 * A FILE IN A GROUP'S DOCUMENT TAB — OSO-613, on the address OSO-612 built.
 *
 * BUILT FROM THE `documents` ROW, NEVER FETCHED. `modules/link-previews/fetch.ts`
 * is the outward crawler, with SSRF guards that block loopback and private
 * addresses — pointing it at our own host would be blocked AND would be the
 * wrong mechanism, because everything on this card is already sitting in a
 * table the caller's own transaction can read.
 *
 * AND IT IS READ UNDER THE READER'S VISIBILITY, like every other internal kind:
 * `findDocumentById` carries the group content rule, so a link to a private
 * group's file resolves for its members and 404s for everybody else, who get a
 * plain link and are told nothing. That is quirk NP6's rule for mentions,
 * applied to a link — the alternative leaks a private group's FILENAMES to
 * whoever the link was forwarded to.
 *
 * NO URL TO THE BYTES. The card links to `/grupper/{slug}/dokumenter/{id}`,
 * which asks about the viewer again when it is opened; a signed media URL on
 * the card would be a credential sitting in a preview, which is the thing
 * OSO-612 exists to stop.
 */
export const DocumentPreviewSchema = z
  .strictObject({
    ...Base,
    kind: z.literal("document"),
    id: z.number().int(),
    /** The display name — which since OSO-611 need not be the filename. */
    title: z.string(),
    /** Lowercased, no dot. `null` on a file that never had one. */
    extension: z.string().nullable(),
    filesize: z.number().int().nonnegative(),
    /** One level, or `null` for a file that sits loose in the tab. */
    folder: z.string().nullable(),
    groupName: z.string(),
    groupSlug: z.string(),
  })
  .meta({ id: "DocumentLinkPreview" });

/**
 * A PERSON'S PROFILE — OSO-769.
 *
 * Signed-in callers only, the rule `GET /users/{id}` applies (OSO-695): an
 * anonymous reader gets the 404 and a plain link, never a name or a face.
 * `bio` is the one line the profile page shows under the name.
 */
export const ProfilePreviewSchema = z
  .strictObject({
    ...Base,
    kind: z.literal("profile"),
    user: UserSummarySchema,
    bio: z.string().nullable(),
  })
  .meta({ id: "ProfileLinkPreview" });

/**
 * Somebody else's page. No access rule applies — the metadata is a crawl of a
 * public URL — but it lives on the same endpoint so one call answers for any
 * link, and so the Expo app has a path to it at all (§2.9). Every field is
 * nullable because most of the web fills in some of them and no site fills in
 * all of them.
 */
export const ExternalPreviewSchema = z
  .strictObject({
    ...Base,
    kind: z.literal("external"),
    title: z.string().nullable(),
    description: z.string().nullable(),
    imageUrl: z.string().nullable(),
    siteName: z.string().nullable(),
  })
  .meta({ id: "ExternalLinkPreview" });

export const LinkPreviewSchema = z
  .discriminatedUnion("kind", [
    GroupPreviewSchema,
    PostPreviewSchema,
    EventPreviewSchema,
    InvitePreviewSchema,
    DocumentPreviewSchema,
    ProfilePreviewSchema,
    ExternalPreviewSchema,
  ])
  .meta({ id: "LinkPreview" });

export type LinkPreview = z.infer<typeof LinkPreviewSchema>;

/**
 * What the click-to-play YouTube facade prints over its poster — OSO-899.
 * From YouTube's oEmbed, fetched by us, so the reader's browser still meets
 * Google for the first time when they press play (OSO-770).
 */
export const YouTubeVideoSchema = z
  .strictObject({
    title: z.string(),
    channel: z.string().nullable(),
  })
  .meta({ id: "YouTubeVideo" });

export type YouTubeVideo = z.infer<typeof YouTubeVideoSchema>;
