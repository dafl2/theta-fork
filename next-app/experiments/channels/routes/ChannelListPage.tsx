"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { ChannelSidebar } from "@/experiments/channels/ChannelSidebar";
import { lastChannel, useChannelMode } from "@/experiments/channels/mode";
import { useCurrentUser } from "@/lib/hooks/useCurrentUser";
import { useMyGroups } from "@/lib/hooks/useMyGroups";
import { useTitle } from "@/lib/hooks/useTitle";
import { useT } from "@/lib/i18n/client";
import m from "@/experiments/channels/messages";

/**
 * Where channel mode lands (OSO-855). On a phone this IS the channel list; on
 * a desktop the list is already the sidebar, so it goes straight on to the
 * channel you last had open — or your first group, or group discovery.
 */
export default function KanalerPage() {
  const t = useT(m);
  useTitle(t.groups);
  const router = useRouter();
  const on = useChannelMode();
  const { data: me } = useCurrentUser();
  const { data: groups } = useMyGroups({ enabled: !!me });

  useEffect(() => {
    if (!on || !groups || !window.matchMedia("(min-width: 1024px)").matches) return;
    const last = lastChannel();
    const slug = groups.find((g) => g.slug === last)?.slug ?? groups[0]?.slug;
    router.replace(slug ? `/gruppe-kanal/${slug}` : "/grupper");
  }, [on, groups, router]);

  return (
    <div className="lg:hidden bg-muted min-h-[calc(100dvh-3.5rem-1px)]">
      <ChannelSidebar />
    </div>
  );
}
