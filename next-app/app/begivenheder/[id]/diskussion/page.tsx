"use client";

import { use } from "react";
import { EventDiscussion, EventDiscussionLoading } from "@/components/EventDiscussion";
import { useV1Event } from "@/lib/hooks/useEvents";
import { useTitle } from "@/lib/hooks/useTitle";
import { BackLink, BackLinkPlaceholder } from "@/components/BackLink";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/events";
import { Card } from "@/components/ui/Card";

/**
 * AN EVENT'S DISCUSSION AS A PAGE (native-feed spec §3.4). The app draws this
 * path natively and links to it from the event page's "Diskussion · N opslag"
 * row; the web has it so that link is valid everywhere. Same component as the
 * event page's inline discussion — nothing here that is not there.
 */
export default function EventDiscussionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { data: event, isLoading } = useV1Event(parseInt(id, 10));
  const t = useT(m);
  useTitle(event ? t.discussionTitle(event.title) : undefined);

  // The page's own frame: the back chip (the event's name is not known yet,
  // so its room is left empty) and the discussion's heading.
  if (isLoading) {
    return (
      <div className="space-y-4">
        <BackLinkPlaceholder href={`/begivenheder/${id}`}><span className="w-40" /></BackLinkPlaceholder>
        <EventDiscussionLoading />
      </div>
    );
  }

  // As the event page: a 404 is the answer, and all three reasons share it.
  if (!event) {
    return (
      <Card className="p-8 text-center">
        <p className="text-muted-foreground">{t.notFound}</p>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <BackLink href={`/begivenheder/${event.id}`}>{event.title}</BackLink>
      <EventDiscussion event={event} asPage />
    </div>
  );
}
