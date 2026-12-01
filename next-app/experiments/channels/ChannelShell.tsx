"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { readChannelMode, setChannelMode, setChannelModeGrant, useChannelMode, useChannelModeGranted } from "@/experiments/channels/mode";
import { useMe } from "@/lib/hooks/useCurrentUser";
import { isComposerRoute } from "@/lib/groupSlug";
import { isStandalonePage } from "@/lib/standalonePages";
import { useT } from "@/lib/i18n/client";
import m from "@/experiments/channels/messages";
import { ChannelSidebar } from "./ChannelSidebar";
import { QuickSwitcher } from "./QuickSwitcher";
import { CHANNEL_BOOT_ATTR, SIDEBAR_WIDTH, SIDEBAR_WIDTH_KEY } from "./channelBoot";
import { RESIZE_HANDLE, useResizableWidth } from "./useResizableWidth";

/**
 * Puts the channel sidebar beside every page while channel mode is on, and
 * is invisible otherwise. Below `lg` there is no sidebar: `/gruppe-kanal` is the
 * list there, the way the Slack app opens on its channel list. The full-page
 * composer and editor stay as in normal mode: the header leaves them too.
 */
export function ChannelShell({ children }: { children: React.ReactNode }) {
  const t = useT(m);
  const on = useChannelMode();
  const granted = useChannelModeGranted();
  const pathname = usePathname();
  // The one reader of the grant (see `setChannelModeGrant`). Signed out, `/me`
  // is `null`: no grant.
  const { data: me } = useMe();
  useEffect(() => {
    // The opt-in too (OSO-1077): this browser's copy follows the server's, so
    // the boot script's guess on the next reload is right; signed out (`null`)
    // it is off. Before the grant, so the store is never on with a stale copy.
    if (me !== undefined) setChannelMode(me?.enabledExperiments?.includes("channels") ?? false);
    setChannelModeGrant(me === undefined ? undefined : (me?.experiments?.includes("channels") ?? false));
  }, [me]);
  // The boot mark has done its job once the mode is read — or was wrong
  // (the native app, a grant it lacks): either way the real layout paints now.
  useEffect(() => {
    if (on || !readChannelMode() || granted === false) {
      document.documentElement.removeAttribute(CHANNEL_BOOT_ATTR);
    }
  }, [on, granted]);
  // Until then the mode reads off, and the mark (`channelBoot.ts`) stands in:
  // the sidebar's room is kept, and a page the mode is about to replace (the
  // feed, a group tab's cover card) is held back rather than painted and
  // swapped. The channel pages paint their own skeletons, so they show.
  const held = !pathname.startsWith("/gruppe-kanal");
  const bare = isComposerRoute(pathname) || isStandalonePage(pathname);
  const shell = on && !bare;
  // THE SAME TREE EITHER WAY, only the `nav` comes and goes: the mode reads
  // off through hydration, and a wrapper that appeared afterwards would
  // remount the whole page under it.
  return (
    <div className={shell ? "group/shell flex" : bare ? undefined : BOOT_ROW}>
      {shell ? (
        <ChannelNav label={t.navLabel} handleLabel={t.resizeSidebar} />
      ) : (
        <div aria-hidden className={bare ? "hidden" : BOOT_NAV} />
      )}
      <div
        className={
          shell ? "flex-1 min-w-0" : bare ? undefined : held ? `${BOOT_PAGE} ${BOOT_HELD}` : BOOT_PAGE
        }
      >
        {children}
      </div>
      {shell && <QuickSwitcher />}
    </div>
  );
}

// Only while `<html>` carries the boot mark; nothing otherwise. The width is
// the boot script's copy of the reader's (`--channel-boot-nav`), capped like
// the real column.
const BOOT_ROW = "[[data-channel-boot]_&]:flex";
const BOOT_NAV =
  "hidden [[data-channel-boot]_&]:lg:block shrink-0 w-[var(--channel-boot-nav,16rem)] max-w-[35vw] sticky top-[calc(3.5rem+1px)] h-[calc(100dvh-3.5rem-1px)] border-r border-border bg-muted";
const BOOT_PAGE = "[[data-channel-boot]_&]:flex-1 [[data-channel-boot]_&]:min-w-0";
const BOOT_HELD = "[[data-channel-boot]_&]:invisible";

function ChannelNav({ label, handleLabel }: { label: string; handleLabel: string }) {
  const { width, handleProps } = useResizableWidth(SIDEBAR_WIDTH_KEY, { ...SIDEBAR_WIDTH, edge: "right" });
  return (
    // `3.5rem + 1px` = the header's `h-14` and its `border-b` (a bare 3.5rem
    // left the page 1px taller than the window, so it scrolled). The row
    // menus' dialogs are portalled out of it (`GroupRowMenu`), so it needs no
    // z-index — one here would cover the header's search results. `max-w`: a
    // width dragged wide on a big screen must leave room for the stream on a
    // smaller one. Below `xl` an open thread (`ThreadPanel`) takes the
    // sidebar's room, as in Slack: beside both, the stream was squeezed to 20rem.
    <div
      className="hidden lg:block group-has-[[data-channel-thread]]/shell:max-xl:hidden shrink-0 sticky top-[calc(3.5rem+1px)] h-[calc(100dvh-3.5rem-1px)] max-w-[35vw]"
      style={{ width }}
    >
      <nav aria-label={label} className="h-full overflow-y-auto border-r border-border bg-muted">
        <ChannelSidebar />
      </nav>
      <div {...handleProps} aria-label={handleLabel} className={`${RESIZE_HANDLE} -right-0.5`} />
    </div>
  );
}
