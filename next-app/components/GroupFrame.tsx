"use client";

import type { ReactNode } from "react";
import type { Group } from "@theta/api-client";
import { StepBackLink } from "./BackLink";
import { GroupHeader } from "./GroupHeader";
import { SuspensionBanner } from "./SuspensionBanner";
import { adminNavItem } from "./GroupAdminSidebar";
import { AdminTitlesOnPhone } from "./SectionPageTitle";
import { READING_COLUMN } from "./pageColumns";
import { cn } from "./ui/cn";
import { useChannelMode } from "@/experiments/channels/mode";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/groups";
import adminMessages from "@/lib/i18n/messages/cGroupAdmin";

export const isGroupAdminPath = (path: string) => /^\/grupper\/[^/]+\/admin(\/|$)/.test(path);

/**
 * THE GROUP'S FRAME — its card and tabs (or, over an admin page, the way
 * back) and the suspension banner — with the page
 * under it. The group layout draws it, and so does a group on its way that
 * this browser already knows (`GroupRouteLoading`, 2026-10-22): the frame is
 * there at once and only the page waits.
 */
export function GroupFrame({
  group,
  path,
  className,
  notice,
  children,
}: {
  group: Group;
  /** The page shown — or the one on its way, which the frame follows at once. */
  path: string;
  className?: string;
  /**
   * Above the card. The layout's own: a notice that reads and clears the URL
   * (`VerificationReturnNotice`) must not be spent by the frame a loading
   * page draws first.
   */
  notice?: ReactNode;
  children: ReactNode;
}) {
  const t = useT(m);
  const ta = useT(adminMessages);
  const channelMode = useChannelMode();
  const adminOverview = `/grupper/${group.slug}/admin`;
  const onAdminPage = isGroupAdminPath(path) && !channelMode;
  const onAdminOverview = onAdminPage && path.split("?")[0].replace(/\/$/, "") === adminOverview;
  return (
    // The whole page — card, tabs and every tab — one column (OSO-1008).
    // An admin page on a computer ends 64px above the window's edge, not
    // 16px: its last card is a form or a "Slet gruppe" button, read and
    // clicked rather than scrolled past.
    <div className={cn("space-y-4", READING_COLUMN, isGroupAdminPath(path) && "lg:pb-12", className)}>
      {/* The card frame is GroupHeader's own now (OSO-588) — it draws
          nothing on a post page, and a frame owned out here could not. */}
      {/* NO GROUP CARD OVER AN ADMIN PAGE: it only pushed the page's own
          content down. On a computer the side menu's admin menu names the
          group and is the way back; on a phone a back link says both.
          Channel mode keeps the card: its admin pages still use the old
          sidebar. */}
      {notice}
      {onAdminPage && !onAdminOverview ? (
        // AN ADMIN PAGE GOES BACK TO THE OVERVIEW (OSO-1167): on a phone the
        // overview's list is the way between the admin pages, where a tab
        // row used to be. Inside the app its own header is the way back.
        <StepBackLink href={adminOverview} className="lg:hidden native-embedded:hidden">
          {ta.administration}
        </StepBackLink>
      ) : onAdminPage ? (
        // THE OVERVIEW GOES BACK TO THE GROUP — like the browser's own
        // button when the page before this was one of the group's own;
        // otherwise (a notification, a shared link) a link to the group, as
        // the browser's back would leave the site. "‹", the group's picture
        // and its name either way, so it looks the same however the reader came.
        <StepBackLink
          href={`/grupper/${group.slug}`}
          group={group}
          picture
          stepsBackFrom={(before) =>
            before === `/grupper/${group.slug}` ||
            (before.startsWith(`/grupper/${group.slug}/`) && !before.startsWith(`/grupper/${group.slug}/admin`))
          }
          className="lg:hidden native-embedded:hidden"
        >
          {t.backToNamed(group.name)}
        </StepBackLink>
      ) : (
        <GroupHeader group={group} />
      )}
      <SuspensionBanner group={group} />
      <AdminTitlesOnPhone value={true}>{children}</AdminTitlesOnPhone>
    </div>
  );
}

/** An admin page's name in the admin menu, from its path — the title its loading view shows. */
export function useAdminPageTitle(group: Group): (path: string) => string | undefined {
  const ta = useT(adminMessages);
  return (path) => {
    const page = path.split("?")[0].slice(`/grupper/${group.slug}/admin`.length).replace(/^\//, "").split("/")[0];
    if (!page) return ta.administration;
    const item = adminNavItem(page);
    return item ? ta[item.label] : undefined;
  };
}
