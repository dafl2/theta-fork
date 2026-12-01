import type { Metadata } from "next";
import { loadGroup, loadGroupPosts } from "@/lib/api/server-reads";
import { DEFAULT_GROUP_FEED_SORT } from "@/lib/groupFeedSort";
import GroupFeedClient from "../GroupFeedClient";
import { ChannelModeRedirect } from "@/experiments/channels/ChannelModeRedirect";
import m from "@/lib/i18n/messages/groups";
import { cookedToPlainText } from "@/lib/processCooked";

/**
 * THE LAST HAND-WRITTEN `fetch` ON THIS ROUTE IS GONE.
 *
 * This read `${BACKEND_URL}/theta/groups/by-slug/{slug}` directly, anonymously,
 * and cached it in the shared Data Cache for 60 seconds. Three things were
 * wrong with that and `thetaServerApi()` fixes all three (§5.4): it goes
 * through the generated client so the shape is the contract's, it FORWARDS THE
 * INCOMING COOKIE so a private group a member follows a link to gets its real
 * title, and it fetches `no-store` — which is the necessary consequence, since
 * a cookie-bearing answer must never be served to the next visitor.
 *
 * A 404 is a real answer here (D7) and falls through to the generic card. A
 * Skjult group gets a real card like a private one (OSO-932): its page opens
 * for anybody with the link, and a link preview is that link being shared.
 */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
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
    },
    twitter: { card: "summary_large_image" },
  };

  try {
    const { slug } = await params;
    /**
     * `loadGroup`, NOT A `thetaServerApi()` CALL OF ITS OWN. It is the same
     * read the layout above already makes, and `cache()` dedupes by function
     * identity — so a second spelling here is a second round trip for one
     * document on the most-visited route in the app. The Data Cache cannot
     * catch it either: these reads are `no-store` by necessity, since they
     * carry a session.
     */
    const group = await loadGroup(slug);
    if (!group) return fallback;

    // Text, not the markdown (OSO-1226): a link preview shows it as it is.
    const description = group.descriptionHtml
      ? cookedToPlainText(group.descriptionHtml).slice(0, 200)
      : t.findYourCommunity;

    return {
      title: group.name,
      openGraph: {
        title: group.name,
        description,
        siteName: "Theta",
        type: "website",
      },
      twitter: { card: "summary_large_image" },
    };
  } catch {
    return fallback;
  }
}

export default async function GroupFeedPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;

  /**
   * THE LAST BLOCKING READ ON THIS SCREEN. The layout already seeds the group
   * document, so the header is in the HTML; the feed itself still waited for
   * the browser. It waited twice over, in fact — `useV1GroupPosts` is gated on
   * `group.can.readContent`, so the posts request could not even start until
   * the group request had answered.
   *
   * The server has no such ordering problem: `loadGroup` is already resolved
   * for this request (the layout read it, `cache()` shares it), so the
   * predicate is in hand before the posts read begins and costs nothing.
   *
   * THE PREDICATE IS CHECKED HERE FOR THE SAME REASON THE HOOK CHECKS IT: a
   * group whose content this viewer may not read answers 404, and asking anyway
   * would be one guaranteed-failed request per visit to every private group
   * somebody is not in. `null` seeds nothing and the client behaves as before.
   */
  const group = await loadGroup(slug);
  const posts =
    group?.can.readContent === true
      ? await loadGroupPosts(slug, DEFAULT_GROUP_FEED_SORT)
      : null;

  const feed = <GroupFeedClient params={params} initialPosts={posts} />;
  // Channel mode is the view of groups you are IN (OSO-855): anyone else —
  // a private group from "Find grupper", a public one you have not joined, an
  // admin of a group above with no membership here (OSO-1513: the channel
  // offered them neither a composer nor Bliv medlem) — keeps this page, whose
  // header is where joining and applying live.
  return group?.viewerMembership?.status === "active" && !group.viewerMembership.isInherited ? (
    <ChannelModeRedirect to={`/gruppe-kanal/${slug}`}>{feed}</ChannelModeRedirect>
  ) : (
    feed
  );
}
