"use client";

import type { ReactNode } from "react";
import { Card } from "./ui/Card";
import { SectionPageTitle } from "./SectionPageTitle";
import { LoadGate } from "./ui/Loading";
import { cn } from "./ui/cn";
import { useT } from "@/lib/i18n/client";
import admin from "@/lib/i18n/messages/groupsAdmin";
import admin2 from "@/lib/i18n/messages/groupsAdmin2";

/**
 * A GROUP ADMINISTRATION PAGE (2026-10-23): its title over its card, as an
 * Indstillinger page has its own (Thea: "show headers above boxes"). The
 * title is the page's frame, there from the tap on (the group layout draws
 * it while the page is on its way, `GroupTabLoading`); under it nothing for
 * a second, then the loader, then the card with everything in it, fading in
 * once (Thea: "make it simple"). `ready` is when all the card shows has come.
 */
export function AdminCard({
  title,
  ready = true,
  className,
  children,
}: {
  title: string;
  ready?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <AdminPage title={title} ready={ready}>
      <Card className={cn("overflow-hidden", className)}>{children}</Card>
    </AdminPage>
  );
}

/** An administration page with cards of its own: its title, then — once `ready` — the page, fading in. */
export function AdminPage({ title, ready = true, children }: { title: string; ready?: boolean; children: ReactNode }) {
  return (
    <div className="space-y-4">
      <AdminPageTitle title={title} />
      <LoadGate ready={ready} once className="space-y-4">
        {children}
      </LoadGate>
    </div>
  );
}

/**
 * An administration page's title over its cards (`SectionPageTitle`, the
 * page's one heading) — the whole of its frame. On a phone the admin menu
 * above names the page, so the title is there for a screen reader only.
 */
export function AdminPageTitle({ title }: { title: string }) {
  return <SectionPageTitle as="h1">{title}</SectionPageTitle>;
}

/**
 * The title each administration page gives itself, by its address's last
 * part — what the group layout draws over the loader while the page is on its
 * way, word for word what the page draws (`*Body`). Undefined for a page it
 * does not know, which takes the tapped row's label instead.
 */
export function useAdminPageTitleFor(): (page: string) => string | undefined {
  const t = useT(admin);
  const t2 = useT(admin2);
  const titles: Record<string, string> = {
    anmodninger: t.pendingRequests,
    statistik: t.stats,
    moderering: t.moderationHeading,
    spam: t.spamReports,
    invitationer: t2.invitations,
    medlemmer: t2.membersAndRoles,
    indstillinger: t.settings,
    bot: t2.groupBot,
    undergrupper: t.subGroups,
    faner: t.tabs,
    gruppechat: t.groupChat,
    massepost: t2.broadcast,
  };
  return (page) => titles[page];
}
