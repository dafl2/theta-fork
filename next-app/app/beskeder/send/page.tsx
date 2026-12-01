"use client";

import { useSearchParams } from "next/navigation";
import { TaskPage, useLeaveTaskPage } from "@/components/TaskPage";
import { SendPostForm } from "@/components/SendPostDialog";
import { useV1Group } from "@/lib/hooks/useGroupPage";
import { useHydrated } from "@/lib/hooks/useHydrated";
import { sharedPathFrom } from "@/lib/shareMessage";
import { showNotice } from "@/lib/notice";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/cPost";
import compose from "@/lib/i18n/messages/dmsCompose";
import feedMessages from "@/lib/i18n/messages/feed";

/**
 * "SEND OPSLAG SOM BESKED" ON A PHONE (OSO-1311, OSO-1532): a post's or a
 * group's Del › Send som besked, as Native's page of the same name — the
 * dialog's form (`SendPostForm`) on a page of its own, a back link to where it
 * was shared from. Once sent it goes back there and says who it went to, as
 * Native's does.
 *
 *   /beskeder/send?del=/opslag/5              a post
 *   /beskeder/send?del=/grupper/haven         a group
 *   /beskeder/send?del=/opslag/5&blandt=haven a post only the group's members can see:
 *                                             only they are offered, never anybody else
 */
export default function SendAsMessagePage() {
  const params = useSearchParams();
  const t = useT(m);
  const tCompose = useT(compose);
  const tFeed = useT(feedMessages);
  const path = sharedPathFrom(params?.get("del") ?? null);
  // An empty `?blandt=` names no group: as if it were not there.
  const blandt = params?.get("blandt") || null;
  const { data: group, isError } = useV1Group(blandt ?? "");
  const leave = useLeaveTaskPage("/feed");
  // The link is this site's address, known in the browser only.
  const hydrated = useHydrated();
  const title = path?.startsWith("/grupper/") ? t.sendGroupAsMessage : t.sendPostAsMessage;
  /**
   * THE NARROWING NEVER FALLS AWAY: a members-only post is not offered to
   * everyone because its group is still loading, failed to load, or the reader
   * is no longer an active member. Until the group is there nobody is offered,
   * and then only its members — or, when that cannot be, nobody, and it says so.
   */
  const waiting = blandt != null && group === undefined && !isError;
  const members = blandt != null && group?.viewerMembership?.status === "active" ? { slug: group.slug, name: group.name } : undefined;

  return (
    <TaskPage title={title} back={{ href: "/feed", label: tFeed.title }}>
      {path == null ? (
        // A hand-made `?del=` that is not one of our own addresses: refused, and said so.
        <p role="alert" className="text-sm text-destructive">
          {tCompose.shareRefused}
        </p>
      ) : waiting || !hydrated ? null : blandt != null && members == null ? (
        <p role="alert" className="text-sm text-destructive">
          {tCompose.membersOnlyUnavailable}
        </p>
      ) : (
        <SendPostForm
          page
          link={`${window.location.origin}${path}`}
          members={members}
          onSent={(said) => {
            showNotice(said);
            leave();
          }}
        />
      )}
    </TaskPage>
  );
}
