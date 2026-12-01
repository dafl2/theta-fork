"use client";

import { use } from "react";
import { isThetaError } from "@theta/api-client";
import { useTitle } from "@/lib/hooks/useTitle";
import { useV1Event, useV1EventPost } from "@/lib/hooks/useEvents";
import { useMarkOpenedRead } from "@/lib/hooks/useNotifications";
import { BackLink } from "@/components/BackLink";
import { PostCard } from "@/components/PostCard";
import { EventInfoSidebar } from "@/components/EventInfoSidebar";
import { useLoadGate } from "@/components/ui/Loading";
import { PostPageLoading, SinglePostLayout } from "@/components/PostPageLoading";
import { ScrollToTopOnMount } from "@/components/ScrollToTopOnMount";
import { BackToModeration } from "@/components/BackToModeration";
import { useModerationReturn } from "@/lib/moderationReturn";
import { useT } from "@/lib/i18n/client";
import mg from "@/lib/i18n/messages/groups";
import me from "@/lib/i18n/messages/events";
import { Card } from "@/components/ui/Card";

/**
 * AN EVENT DISCUSSION POST'S OWN PAGE — the event's counterpart of a group
 * post's page, in the same frame (`SinglePostLayout`): "Tilbage til
 * diskussionen" back to the event, the post as a full card, and on a desktop
 * the event's box where a group post shows the group's.
 *
 * This is the permalink the server mints for an event post
 * (`eventPostPermalink`), so "Gå til opslag", share and the post's own link
 * all land here. It used to be the event page with `#opslag-{id}`, and the
 * anchor was not there yet when the browser looked for it: the discussion is
 * drawn after the page.
 */
export default function EventPostPage({ params }: { params: Promise<{ id: string; postId: string }> }) {
  const { id: rawId, postId: rawPostId } = use(params);
  const eventId = Number(rawId);
  const postId = Number(rawPostId);
  const valid = Number.isInteger(eventId) && eventId > 0 && Number.isInteger(postId) && postId > 0;

  const t = useT(mg);
  const te = useT(me);
  const { data: post, error, isFetchedAfterMount } = useV1EventPost(valid ? eventId : 0, valid ? postId : 0);
  const { data: event } = useV1Event(valid ? eventId : 0);
  const gate = useLoadGate(!!post, { once: true });
  // Opening the post reads its notifications (OSO-1051).
  useMarkOpenedRead(post ? { postId: post.id } : null);
  useTitle(post?.excerpt?.slice(0, 60) || post?.title || event?.title);

  const eventHref = `/begivenheder/${valid ? eventId : ""}`;
  // Opened from the moderation queue's "Vis i kontekst": back to the queue.
  const moderationReturn = useModerationReturn();
  // The discussion is the event page's, or its own page in the app.
  const stepsBackToDiscussion = (before: string) => before === eventHref || before === `${eventHref}/diskussion`;
  const back = moderationReturn ? (
    <BackToModeration ret={moderationReturn} />
  ) : (
    <BackLink href={eventHref} stepsBackFrom={stepsBackToDiscussion}>
      {t.backToDiscussion}
    </BackLink>
  );
  // The event's box comes with it; its room is kept meanwhile.
  const sidebar = event ? <EventInfoSidebar event={event} /> : <div />;

  if (!valid || isThetaError(error, "notFound")) {
    return (
      <SinglePostLayout
        back={
          moderationReturn ? (
            <BackToModeration ret={moderationReturn} />
          ) : (
            <BackLink href={eventHref}>{te.backToEvent}</BackLink>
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

  if (!post || !gate.show) return <PostPageLoading back={{ label: t.backToDiscussion, href: eventHref, stepsBackFrom: stepsBackToDiscussion }} />;

  return (
    <SinglePostLayout back={back} sidebar={sidebar} className={gate.fade ? "animate-arrive" : undefined}>
      <PostCard post={post} variant="detail" highlightOnPage freshAfterMount={isFetchedAfterMount && !error} commentAttachments={event?.can.commentWithAttachment ?? false} />
    </SinglePostLayout>
  );
}
