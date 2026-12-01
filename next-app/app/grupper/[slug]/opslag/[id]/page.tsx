import type { Metadata } from "next";
import SinglePostClient from "./SinglePostClient";
import { loadGroup, loadPost } from "@/lib/api/server-reads";
import { parsePostId } from "@/lib/postHref";
import m from "@/lib/i18n/messages/groups";
import { cookedToPlainText } from "@/lib/processCooked";
import { ChannelModeRedirect } from "@/experiments/channels/ChannelModeRedirect";

const BASE_URL = process.env.NEXT_PUBLIC_BASE_URL ?? "https://app.theta.dk";

/**
 * ============================================================================
 * THE SERVER READS THIS ROUTE ALREADY MADE, KEPT INSTEAD OF THROWN AWAY
 * ============================================================================
 *
 * `generateMetadata` below has always fetched the group and — for a public
 * group — the post, to build the share card. Both answers were then discarded,
 * and `SinglePostClient` fetched the same two documents again from the browser
 * once its bundle had loaded. So the page paid for four reads to show two, and
 * the two that mattered started only after ~470 kB of JavaScript had arrived.
 *
 * `lib/api/server-reads.ts` makes each read once per request, whoever asks
 * first — this file, the metadata below, and the layout above, which seeds the
 * GROUP half and has to, because its loading gate gets there before this page
 * does. Two things follow here:
 *
 *  1. **The post is in the HTML.** `useFeedItem` finds its entry during the
 *     server render, so `SinglePostClient` renders the card rather than its
 *     skeleton and the text is painted before hydration.
 *  2. **The post read stops being a BLOCKING one** — not a saved request.
 *     `useFeedItem` spreads `livePollOptions()`, whose `staleTime: 0` is
 *     mandatory for reasons that file states, so the client still re-reads the
 *     post on mount. It does it behind content that is already on screen, and
 *     it was going to make that request a second later anyway at the 1 Hz poll.
 *     (The group half IS a saved request: `useV1Group` keeps a five-minute
 *     `staleTime`.)
 *
 * The `?ifChanged=` token from the server read is NOT threaded into the seed,
 * so that first client re-read is a full document rather than an `unchanged`
 * tick. Doing so means giving `useIfChanged` a way to be seeded, which is a
 * bigger change than the ~15 kB it saves once per page view.
 *
 * WHO CAN NOW READ WHAT, which is the question to ask of anything that moves
 * content into the document. The seeded read carries the viewer's cookie
 * (§5.4), so the row-level rules answer it exactly as they answer the browser's
 * own fetch: a post in a private or secret group is a 404 for anyone who is not
 * a member, and seeds nothing — unless its author made it public (OSO-931),
 * when it is exactly as readable as a public group's post below.
 *
 * A PUBLIC GROUP'S POST IS DIFFERENT, AND THIS IS THE DELIBERATE PART.
 * `GET /posts/{id}` is viewer-scoped, not session-required, and
 * `db/visibility.ts#groupVisible(col, null)` resolves to "public group" for an
 * anonymous caller — so `loadPost` resolves WITHOUT a cookie for a public
 * group, and so does `loadGroup` (which uses `groupExists`). `middleware.ts`
 * lets a non-browser request through with no session precisely so link
 * previews work, and such a request now gets the post's full body in the HTML
 * where it used to get a 200-character excerpt in an OG tag.
 *
 * That is a widening, and it is accepted rather than accidental: the backend
 * already serves exactly this document to any anonymous caller who asks
 * `/api/v1/posts/{id}` directly, so nothing becomes readable that was not
 * already: a scraper is saved a request, not given access. The rule to keep is
 * that the widening stops at `public_group` — it does, because the backend
 * makes it stop there, not because this file checks. `middleware.ts` carries
 * the same note, since its own comment used to say the shell was empty.
 *
 * And the response may hold viewer-shaped data: this route is dynamic
 * (`headers()`, via `thetaServerApi`) and Next serves it
 * `private, no-cache, no-store` — verified on the production build.
 */

/**
 * Open Graph for one post.
 *
 * TWO REQUESTS, BOTH THROUGH THE GENERATED CLIENT — the group by the slug in
 * the URL (D8: no by-slug lookup hop) and the post by its id. Neither is a
 * hand-written `fetch` against `/theta/*` any more, and the post read carries
 * the viewer's cookie (§5.4) so a private group's post resolves for a member
 * rather than 404ing for everybody.
 *
 * The privacy rule below is load-bearing: post content is only ever exposed
 * for a PUBLIC group, or for a post its author made public (OSO-931,
 * `post.isPublic` — which the server sets only in a group that allows it).
 * Otherwise a private group gets a shareable preview of the group itself,
 * never of what was written in it — a Skjult group too, like a private one
 * (OSO-932). A `notFound` gets the generic card (D7).
 *
 * A denied read and a missing one are the same answer (D7) and both get the
 * generic card; so does a transport failure, because a share preview is not
 * worth failing a page render over. That is now the loaders' `null` rather than
 * a `catch` here.
 */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string; id: string }>;
}): Promise<Metadata> {
  // The card is Danish whoever asks (docs/i18n/README.md, link previews).
  const t = m.da;
  const fallback: Metadata = {
    title: { absolute: "Theta" },
    openGraph: {
      title: "Theta",
      description: t.findYourCommunity,
      siteName: "Theta",
      type: "website",
      images: [{ url: `${BASE_URL}/icon-192.png` }],
    },
    twitter: { card: "summary_large_image" },
  };

  const { slug, id } = await params;
  const postId = parsePostId(id);
  if (postId === null) return fallback;

  const group = await loadGroup(slug);
  if (!group) return fallback;

  let title = group.name;
  let description = group.descriptionHtml ? cookedToPlainText(group.descriptionHtml).slice(0, 200) : t.findYourCommunity;
  const image = group.coverImageUrl ?? `${BASE_URL}/icon-192.png`;

  const publicGroup = group.privacyLevel === "public_group";
  // The post is read either way (`loadPost` is the page's own read, cached
  // per request); only a public one's words go into the card.
  const post = await loadPost(postId);
  if (publicGroup || post?.isPublic) {
    // A POST THAT DID NOT RESOLVE FALLS ALL THE WAY BACK, not to the group's
    // card. `loadPost` returns `null` where the old inline read threw, and a
    // `return` is what keeps that difference from being a behaviour change:
    // without it, unfurling a deleted post in a public group would answer with
    // the GROUP's name, description and cover instead of the generic card. The
    // paragraph above says both cases get the generic card; this is what makes
    // that true.
    if (!post) return fallback;

    // `title` is `string | null` and means it (C3), so the excerpt is the
    // headline and the title is not a UUID to be guarded against.
    const rawText = post.excerpt.replace(/<[^>]*>/g, "").trim();
    title = rawText.slice(0, 70) || post.title || group.name;
    description = rawText.slice(0, 200) || description;
  }

  return {
    title,
    openGraph: {
      title,
      description,
      siteName: "Theta",
      type: "website",
      images: [{ url: image }],
    },
    twitter: { card: "summary_large_image" },
  };
}

export default async function SinglePostPage({
  params,
}: {
  params: Promise<{ slug: string; id: string }>;
}) {
  const { slug, id } = await params;
  const postId = parsePostId(id);

  /**
   * ONLY THE POST. The group document is `layout.tsx`'s to seed — it gates
   * every route under this slug, so it has to be seeded there or this page
   * never renders — and `loadGroup` is shared, so asking for it here again
   * would be a second copy of the same document, not a second request.
   *
   * `null` — an unparseable id, a 404, or a failed server read — is passed down
   * as-is and seeds nothing, leaving `SinglePostClient` to fetch exactly as it
   * used to and to render its own "findes ikke" from the answer it gets.
   */
  const post = postId === null ? null : await loadPost(postId);

  const page = <SinglePostClient params={params} postId={postId} initialPost={post} />;
  // Channel mode (OSO-855): a member opens the post as its thread in the
  // channel — notifications, search and shared links all point here. A post
  // that did not resolve keeps this page and its "findes ikke", and so does an
  // inherited admin, who is not in the group (OSO-1513). The group read is the
  // layout's, so this costs no request.
  const group = post ? await loadGroup(slug) : null;
  return group?.viewerMembership?.status === "active" && !group.viewerMembership.isInherited ? (
    <ChannelModeRedirect to={`/gruppe-kanal/${slug}?traad=${postId}`}>{page}</ChannelModeRedirect>
  ) : (
    page
  );
}
