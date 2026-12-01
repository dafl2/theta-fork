"use client";

import { usePathname } from "next/navigation";
import { UnifiedGroupSidebar } from "@/components/GroupAdminSidebar";
import { SideMenu } from "@/components/SideMenu";
import { activeGroupSlug, isComposerRoute } from "@/lib/groupSlug";
import { useChannelMode } from "@/experiments/channels/mode";
import { MenuColumnOutlet } from "@/components/NavigationPending";
import { MENU_COLUMN } from "@/components/pageColumns";

export default function GrupperLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const groupSlug = activeGroupSlug(pathname);
  const channelMode = useChannelMode();
  /**
   * WHICH LEFT COLUMN. `SideMenu`, the same menu as the feed — on a group's
   * admin pages it folds and carries that group's admin menu itself. Channel
   * mode draws its own list, and keeps `UnifiedGroupSidebar` on admin pages,
   * where its list has no admin navigation to offer.
   */
  const adminSidebar = channelMode && /^\/grupper\/[^/]+\/admin(\/|$)/.test(pathname);
  if (isComposerRoute(pathname)) return children;

  return (
    // Channel mode: a member's tab pages sit edge to edge under the channel
    // header, like the stream (`ChannelTabPage` carries the attribute, and its
    // own height below the header).
    <div className="min-h-below-header flex flex-col bg-ground has-[[data-channel-tab-page]]:bg-surface has-[[data-channel-tab-page]]:min-h-0">
      {/* 16px ON EVERY SIDE, AT EVERY WIDTH — the same page margin as events,
          notifikationer, profile and admin, so the same element (a back link,
          a card) sits in the same place on every page. OSO-276 had tightened
          phones to 8px/12px for this section alone. */}
      <div className="w-full flex-1 max-w-[1400px] mx-auto flex gap-4 px-4 py-4 has-[[data-channel-tab-page]]:max-w-none has-[[data-channel-tab-page]]:p-0">
        {adminSidebar ? (
          // 320px at every width: `UnifiedGroupSidebar` is a fixed `w-80`,
          // and only channel mode (an experiment) draws it.
          <div className="hidden lg:block w-80 shrink-0">
            <div className="sticky top-[4.5625rem]">
              <UnifiedGroupSidebar slug={groupSlug} />
            </div>
          </div>
        ) : (
          // Channel mode draws its own group list instead.
          !channelMode && (
            <div className={MENU_COLUMN}>
              <div className="sticky top-[4.5625rem]">
                <SideMenu />
              </div>
            </div>
          )
        )}

        {/* A link to another page beside the menu: its column stands here. */}
        {adminSidebar || channelMode ? (
          <div className="flex-1 min-w-0">{children}</div>
        ) : (
          <MenuColumnOutlet>
            <div className="flex-1 min-w-0">{children}</div>
          </MenuColumnOutlet>
        )}
      </div>
    </div>
  );
}
