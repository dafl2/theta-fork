"use client";

import { use } from "react";
import { isThetaError, type Post } from "@theta/api-client";
import { useFeedItem } from "@/lib/hooks/useFeedItem";
import { useTitle } from "@/lib/hooks/useTitle";
import { useV1Group } from "@/lib/hooks/useGroupPage";
import { useMarkOpenedRead } from "@/lib/hooks/useNotifications";
import { StepBackLink } from "@/components/BackLink";
import { PostCard } from "@/components/PostCard";
import { GroupInfoSidebar } from "@/components/GroupInfoSidebar";
import { PostPageLoading, SinglePostLayout } from "@/components/PostPageLoading";
import { useLoadGate } from "@/components/ui/Loading";
import { ScrollToTopOnMount } from "@/components/ScrollToTopOnMount";
import { BackToModeration } from "@/components/BackToModeration";
import { useModerationReturn } from "@/lib/moderationReturn";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/groups";
import { Card } from "@/components/ui/Card";

/**
 * ============================================================================
 * THE WAY BACK IS THE BROWSER'S (OSO-774, OSO-1315)
 * ============================================================================
 *
 * The post heads its card with the group's tab, as it does in /feed
 * (`PostCard`'s `GroupTab`, "Haven ›"), at every width: it is the way TO the
 * group, and on a phone the only thing naming it, since the "om gruppen"
 * column is not drawn there. The way BACK is the browser's or the phone's own.
 * The "‹ Diskussionen" chip that used to sit above the card is gone, or the
 * page would say "‹ Haven" and "Haven ›", two arrows each way to one place.
 *
 * Two arms keep a chip, because neither has the tab to say it: a post opened
 * from the moderation queue goes back to the queue (`BackToModeration`), and a
 * post that is gone has no card, so it links to its group (`BackLink`, which
 * says "‹" only when a click steps back).
 */
export default function SinglePostClient({
  params,
  postId,
  initialPost,
}: {
  params: Promise<{ slug: string; id: string }>;
  /**
   * The id, ALREADY PARSED by `page.tsx`, because this used to run its own
   * `parseInt` and the two parsers disagreed — see `parsePostId` there for the
   * post that ended up seeded under another post's key. `null` is a segment
   * that is not an address, and lands on the "findes ikke" arm below via
   * `useFeedItem`'s `enabled: postId > 0`.
   */
  postId: number | null;
  /**
   * The post as `page.tsx` read it on the server, or `null` when that read did
   * not resolve. It is what makes the card — rather than the skeleton below —
   * the thing in the HTML; everything else on this screen is unchanged, and a
   * `null` here leaves the hook fetching exactly as it always did.
   */
  initialPost?: Post | null;
}) {
  const t = useT(m);
  const { slug } = use(params);
  const {
    data: post,
    error,
    isFetching,
    isFetchedAfterMount,
    refetch,
  } = useFeedItem(postId ?? 0, initialPost);
  // One request for the group, addressed by the slug in the URL (D8).
  const { data: group } = useV1Group(slug);
  // Opening the post reads its notifications (OSO-1051); the group's badge
  // is GroupLayoutClient's, which wraps this page.
  useMarkOpenedRead(post ? { postId: post.id } : null);
  const gate = useLoadGate(!!post, { once: true });

  /**
   * A POST THAT DOES NOT RESOLVE IS AN ANSWER, NOT A WAIT — and the answer is
   * read the way every detail screen reads it (`GroupLayoutClient`,
   * `EventDetailClient`, `ProfileClient`, the document page): `notFound` IS
   * "findes ikke", and ONLY `notFound` is. D7 already folds "deleted" and "no
   * longer yours to read" into that one code server-side, so narrowing to it
   * loses nothing — while the whole-4xx reading this briefly had would let a
   * 429 from this page's own 1 Hz poll tear down a post mid-read and call it
   * nonexistent for the rest of the limiter window.
   *
   * AND THE REFUSAL OUTRANKS A REMEMBERED COPY (OSO-675). react-query keeps
   * `data` when a refetch fails, so `!post` alone cannot say "gone": the
   * server-seeded copy (OSO-673) survived the mount re-read's 404, and a post
   * deleted mid-view survived the poll's — either way a document the server
   * had just refused stayed on screen while every following poll 404ed behind
   * it.
   *
   * `!isFetching` is what keeps the latch honest across visits: the error is
   * sticky and the cache entry outlives this screen (`gcTime`), so re-opening
   * a post that has recovered from a one-off 404 would otherwise paint
   * "findes ikke" for the first frame while the mount re-read that is about
   * to succeed is still in flight.
   */
  // Opened from the moderation queue's "Vis i kontekst": the way back is to
  // the queue, not to the discussion (`lib/moderationReturn.ts`).
  const moderationReturn = useModerationReturn();
  const notFoundAnswer = isThetaError(error, "notFound");
  const gone = notFoundAnswer && !isFetching;
  // Not the refused document's text in the tab title on the gone arm.
  useTitle(gone ? group?.name : post?.excerpt?.slice(0, 60) || post?.title || group?.name);

  if (postId === null || gone) {
    return (
      /* The same chip a found post has, in the same place — only the label
         differs, since there is no discussion here to go back to. */
      <SinglePostLayout
        back={
          moderationReturn ? (
            <BackToModeration ret={moderationReturn} />
          ) : (
            <StepBackLink href={`/grupper/${slug}`} group={group}>
              {group?.name ?? t.backToDiscussion}
            </StepBackLink>
          )
        }
      >
        <ScrollToTopOnMount />
        <Card className="p-8 text-center">
          <p className="text-sm text-muted-foreground">
            {t.postNotFound}
          </p>
        </Card>
      </SinglePostLayout>
    );
  }

  /**
   * A 5xx OR A DEAD NETWORK IS NOT A DECISION (`queryRetry.ts`), so it never
   * says "findes ikke" — with nothing to show it gets `GroupLayoutClient`'s
   * neutral arm instead: what happened, and the retry a refusal deliberately
   * does not offer. Stable across the poll's own re-attempts (no `isFetching`
   * term), so it does not flicker against the skeleton once a second. A
   * transient failure WITH a remembered post falls through and keeps the post
   * on screen — the right thing to show through a blip.
   */
  if (error && !notFoundAnswer && !post) {
    return (
      <div className="flex flex-col items-center justify-center h-64 gap-2 text-center text-subtle-foreground">
        <div>{t.postLoadFailedHeading}</div>
        <div className="text-sm">{t.checkConnection}</div>
        <button type="button" onClick={() => refetch()} className="text-primary underline">
          {t.tryAgain}
        </button>
      </div>
    );
  }

  if (!post || !gate.show) return <PostPageLoading />;

  return (
    <SinglePostLayout
      back={moderationReturn && <BackToModeration ret={moderationReturn} />}
      // The group's boxes come with it; their room is kept meanwhile.
      sidebar={group ? <GroupInfoSidebar group={group} /> : <div />}
      className={gate.fade ? "animate-arrive" : undefined}
    >
      {/* The thread is the card's own read now (OSO-563) — one query
          key, whether the card is drawn here or in a feed. `showGroup` is
          the group's tab across its top (see the head of this file). */}
      <PostCard
        post={{ ...post, comments: [] }}
        variant="detail"
        showGroup
        highlightOnPage
        // What is new is decided from this visit's own read (OSO-633), not
        // a copy cached — or replayed by Back — from an earlier visit.
        freshAfterMount={isFetchedAfterMount && !error}
        // Never "still loading": GroupLayoutClient draws this page only once the group is in.
        allowAnonymousComments={group?.allowAnonymousPosts ?? false}
        // OSO-931: a non-member reading a PUBLIC post — its thread is the
        // group's content, and the group says this viewer may not read it.
        commentsLocked={group?.can?.readContent === false}
      />
    </SinglePostLayout>
  );
}
