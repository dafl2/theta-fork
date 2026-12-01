"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useChannelMode } from "@/experiments/channels/mode";
import { useCurrentUser } from "@/lib/hooks/useCurrentUser";

/**
 * Swaps a feed-shaped page for its channel-mode counterpart: `/feed` for
 * `/gruppe-kanal`, a group's Diskussion tab for its channel. Only ever acts on
 * "on" — the mode reads "off" through hydration, so acting on "off" would
 * bounce every member with the mode on. And only for a signed-in reader:
 * the setting outlives a logout, and `/gruppe-kanal` is behind the login.
 * The URL's `#hash` goes along: a notification's `#kommentar-N` is what makes
 * the thread scroll to the reply it is about.
 */
export function ChannelModeRedirect({
  to,
  children,
}: {
  to: string;
  children: React.ReactNode;
}) {
  const { data: me } = useCurrentUser();
  const on = useChannelMode() && !!me;
  const router = useRouter();
  useEffect(() => {
    if (on) router.replace(to + window.location.hash);
  }, [on, to, router]);
  return on ? null : children;
}
