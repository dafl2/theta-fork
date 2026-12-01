"use client";

import { useEffect } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useTabRow } from "@/components/PendingTab";
import { SteadyLabel, TabRow, tabClass } from "@/components/ui/TabRow";
import { useExperiment } from "@/experiments/core";
import { useMe } from "@/lib/hooks/useCurrentUser";
import { useT } from "@/lib/i18n/client";
import m from "@/experiments/news/messages";

export type FeedTab = "groups" | "news";

/** Nyheder's own address (OSO-1119): a real page, so a reload and Back keep it. */
export const NEWS_PATH = "/feed/nyheder";
const TABS: { tab: FeedTab; href: string }[] = [
  { tab: "groups", href: "/feed" },
  { tab: "news", href: NEWS_PATH },
];

/**
 * The chosen tab, from the address: the tapped one at once (`useTabRow`),
 * before the router has the new page. Only a pending FEED tab counts: a link
 * away from the feed (a group, a post) keeps the tab it left, so Nyheder does
 * not flip to the group feed while that page loads.
 */
export function useFeedTab(): FeedTab {
  const current = useTabRow().current;
  const pathname = usePathname();
  const address = TABS.some((t) => t.href === current) ? current : pathname;
  return address === NEWS_PATH ? "news" : "groups";
}

/**
 * GRUPPER | NYHEDER (OSO-1075, OSO-1119): two equal tabs over the feed, the
 * site's one tab row (`TabRow`, `fill`) with a LINK per page, as a group's
 * tabs are (`GroupHeader`), so the sliding bar comes with it. Grupper is
 * `/feed`, Nyheder `/feed/nyheder`; both are the one `FeedClient` in
 * `app/feed/layout.tsx`, which stays mounted between them, so the feed is
 * hidden, never unmounted, while Nyheder is chosen.
 */
export function FeedTabs() {
  const t = useT(m);
  const tabRow = useTabRow();
  const labels: Record<FeedTab, string> = { groups: t.groupsTab, news: t.newsTab };
  const chosen = useFeedTab();
  return (
    <TabRow label={t.tabsLabel} activeKey={tabRow.current} fill className="mb-4">
      {TABS.map(({ tab, href }) => (
        <Link
          key={tab}
          href={href}
          scroll={false}
          onClick={(e) => tabRow.onTabClick(e, href)}
          data-active={tab === chosen}
          aria-current={tab === chosen ? "page" : undefined}
          className={tabClass(tab === chosen)}
        >
          <SteadyLabel>{labels[tab]}</SteadyLabel>
        </Link>
      ))}
    </TabRow>
  );
}

/**
 * `/feed/nyheder`'s page. The tab itself is drawn by the feed's layout; this
 * only sends a reader WITHOUT the active experiment to `/feed`, once `/me` has
 * answered (before that, nobody is known to lack it; a failed first read is no
 * answer either, so a network blip does not throw anyone off the tab). Until
 * then, and for them, the layout draws the plain feed, as on `/feed`.
 */
export function NewsRoute() {
  const router = useRouter();
  const { data: me } = useMe();
  const { active } = useExperiment("news");
  const answered = me !== undefined;
  useEffect(() => {
    if (answered && !active) router.replace("/feed");
  }, [answered, active, router]);
  return null;
}
