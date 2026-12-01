"use client";

import { useSearchParams } from "next/navigation";

/**
 * "VIS I KONTEKST" REMEMBERS WHERE IT CAME FROM.
 *
 * A moderator following a report to the post it is about wants to get back to
 * the queue — the same group's queue, on the same tab — not to the post's
 * discussion. The queue's links carry that in the query string
 * (`?fra=moderering&gruppe={slug}&fane={tab}`), and a post page that finds it
 * swaps its usual back link for "Tilbage til Indhold & moderering"
 * (`BackToModeration`). A query string and not state: it survives a reload and
 * a link opened in a new tab.
 */
export interface ModerationReturn {
  /** The group whose queue the moderator came from. */
  groupRef: string;
  /** The queue's tab, when it was not the default ("Afventer"). */
  tab: string | null;
}

/** The queue's own address for a return — the tab in `?fane=` when set. */
export function moderationQueueHref({ groupRef, tab }: ModerationReturn): string {
  return `/grupper/${groupRef}/admin/moderering${tab ? `?fane=${encodeURIComponent(tab)}` : ""}`;
}

/** `href` with the return marker added before any `#fragment`. */
export function withModerationReturn(href: string, ret: ModerationReturn): string {
  const hashAt = href.indexOf("#");
  const path = hashAt === -1 ? href : href.slice(0, hashAt);
  const hash = hashAt === -1 ? "" : href.slice(hashAt);
  const query = new URLSearchParams({ fra: "moderering", gruppe: ret.groupRef });
  if (ret.tab) query.set("fane", ret.tab);
  return `${path}${path.includes("?") ? "&" : "?"}${query.toString()}${hash}`;
}

/** The return this page was opened with, or `null` when it was not. */
export function useModerationReturn(): ModerationReturn | null {
  const params = useSearchParams();
  if (params?.get("fra") !== "moderering") return null;
  const groupRef = params.get("gruppe");
  if (!groupRef) return null;
  return { groupRef, tab: params.get("fane") };
}
