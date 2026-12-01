import type { ReactNode } from "react";
import FeedClient from "./FeedClient";
import { ChannelModeRedirect } from "@/experiments/channels/ChannelModeRedirect";
import { PendingTabProvider } from "@/components/PendingTab";
import { recentDayCounts, RECENT_DAYS } from "@/lib/changelog";

/**
 * The feed is a client surface — infinite query, live polling, an observer on
 * the last card — so this thin server component exists for one reason: the
 * changelog lives on disk, and reading it needs `fs` (OSO-621).
 *
 * The data goes down as a plain prop rather than as a server component slotted
 * into the client tree, because it is three strings and a date. `GroupFeedClient`
 * is the same shape a route away.
 *
 * A LAYOUT, NOT A PAGE (OSO-1119): `/feed` and `/feed/nyheder` (the news
 * experiment's tab) are the same `FeedClient`, which reads the tab from the
 * address. As the layout it stays mounted between the two, so going back to
 * Grupper finds the feed in the order and pages it was left with (OSO-622).
 * The pages themselves draw nothing (`/feed/nyheder` only redirects a reader
 * without the experiment). `PendingTabProvider` marks a tapped tab at once.
 *
 * NO LONGER SENT ON TO `/velkommen` (2026-11-30): a new member is welcomed in
 * the feed itself, by two posts at their sign-up (`WelcomePosts`).
 */
export default function FeedLayout({ children }: { children: ReactNode }) {
  return (
    <ChannelModeRedirect to="/gruppe-kanal">
      <PendingTabProvider>
        <FeedClient recentDays={recentDayCounts(RECENT_DAYS)} />
        {children}
      </PendingTabProvider>
    </ChannelModeRedirect>
  );
}
