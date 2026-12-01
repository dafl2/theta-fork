"use client";

import type { Group } from "@theta/api-client";
import { ChannelHeader } from "./ChannelHeader";

/**
 * Whether a group page under `/grupper/{slug}` draws the channel header rather
 * than GroupHeader's card: a member's tab pages (Medlemmer, Begivenheder, …).
 * The admin pages keep their own navigation, a post page is the channel's
 * thread for a member already (it redirects), and a non-member keeps the
 * normal group page, join button and all: an inherited admin too, whose
 * membership is only the parent's (OSO-1513).
 */
export function showsChannelHeader(group: Group, pathname: string): boolean {
  return (
    group.viewerMembership?.status === "active" &&
    !group.viewerMembership.isInherited &&
    !/^\/grupper\/[^/]+\/(admin|opslag)(\/|$)/.test(pathname)
  );
}

/**
 * A tab page in channel mode: the stream's header on top, edge to edge, so
 * going from Beskeder to Medlemmer keeps one header and one tab row instead
 * of swapping to the cover card 250px lower. `data-channel-tab-page` is what
 * `app/grupper/layout.tsx` drops its grey padding for.
 */
export function ChannelTabPage({ group, children }: { group: Group; children: React.ReactNode }) {
  return (
    <div data-channel-tab-page="" className="min-h-[calc(100dvh-3.5rem-1px)] bg-surface">
      <ChannelHeader group={group} />
      <div className="p-3 sm:p-4">{children}</div>
    </div>
  );
}
