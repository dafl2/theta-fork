import { AccessibilityInfo } from "react-native";

import { liveThrottle } from "../../../next-app/lib/liveThrottle";
import type { TabKey } from "../tabs";

type Counts = Partial<Record<TabKey, number>>;
type WithBadges = { id: number; badges: { unreadConversationCount: number; unreadNotificationCount: number } };

/**
 * The dock's last counts and whose they were (OSO-1339), kept across the
 * dock's unmounts — it is gone under a post, a thread or the keyboard — so a
 * rise while it was away is said when it comes back. `waiting`: the app opened
 * on the `/me` kept from last time (OSO-1068), and the server's own counts are
 * the first count, never a rise; till they land, nothing is compared.
 */
export const lastDockCounts: { who: number | null; current: Counts | null; waiting: boolean } = { who: null, current: null, waiting: false };

/** The dock's rises, at most one every few seconds, as every other announcement (`liveThrottle`). */
export const sayRise = liveThrottle((text) => AccessibilityInfo.announceForAccessibility(text));

/** A `/me`'s counts, as the dock's tabs show them. */
export function dockBadges(me: WithBadges): Counts {
  return { beskeder: me.badges.unreadConversationCount, notifikationer: me.badges.unreadNotificationCount };
}

/** The app opened on the kept `/me`: wait for the server's counts. */
export function waitForFreshCounts() {
  lastDockCounts.who = null;
  lastDockCounts.current = null;
  lastDockCounts.waiting = true;
}

/** The server's `/me` has landed: if the dock was waiting, its counts are where it starts. */
export function freshCounts(me: WithBadges) {
  if (!lastDockCounts.waiting) return;
  lastDockCounts.waiting = false;
  lastDockCounts.who = me.id;
  lastDockCounts.current = dockBadges(me);
}

/** Signed out: the next sign-in's counts are a first count, and nothing still waiting is said. */
export function forgetDockCounts() {
  lastDockCounts.who = null;
  lastDockCounts.current = null;
  lastDockCounts.waiting = false;
  sayRise.stop();
}
