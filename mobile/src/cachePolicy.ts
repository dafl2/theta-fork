/**
 * Which queries the cold-start snapshot keeps and how much of each
 * (src/cache.ts). Pure, so scripts/check-cache.cjs runs it under plain node.
 */

import type { FeedSort } from "../../next-app/lib/feedSort";

export const FEED_KEY = ["feed"] as const;
/** The feed in one order; "newest" is the feed's own key, which the rest of the app refreshes by. */
export const feedKey = (sort: FeedSort): readonly unknown[] => (sort === "newest" ? FEED_KEY : [...FEED_KEY, sort]);

export type Key = readonly unknown[];
export const isFeed = (key: Key) => key[0] === FEED_KEY[0];
/** An admin's dry runs and searches (admin/settings/TreeScreens.tsx): other people's names, and no use offline. */
const DRY_RUNS: readonly unknown[] = ["audience-preview", "move-preview", "move-targets"];
/**
 * A group and its lists, but not its posts in another order (those are read
 * afresh when chosen, GroupScreen), and not an admin's dry runs, which would
 * take the few group places from the groups themselves.
 */
export const isGroup = (key: Key) => key[0] === "group" && !(key[2] === "posts" && key.length > 3) && !DRY_RUNS.includes(key[2]);
export const isPostDetail = (key: Key) => key[0] === "post" && key[1] === "detail";
export const isThread = (key: Key) => key[0] === "post" && key[1] === "comments";
/** The feed's banner and cards (FeedPrompts.tsx): kept, so a cold start does not push the cached feed down when they come in. */
export const FEED_PROMPTS_KEY = "feed-prompts";
export const isFeedPrompt = (key: Key) => key[0] === FEED_PROMPTS_KEY;
/** Beskeder's polled inbox (src/dm/hooks.ts), not a search's or Ulæste's list: readable offline (OSO-1068). */
export const isInbox = (key: Key) => key.length === 2 && key[0] === "dm" && key[1] === "conversations";
/** A profile (src/profile/hooks.ts); the snapshot keeps only the member's own — the Profil tab, offline. */
export const isProfile = (key: Key) => key.length === 2 && key[0] === "user";
/** The feed in its own order only: a cold start opens on it, and another order is read afresh (FeedScreen). */
export const isNewestFeed = (key: Key) => isFeed(key) && key.length === 1;
export const kept = (key: Key) => isNewestFeed(key) || isGroup(key) || isPostDetail(key) || isThread(key) || isFeedPrompt(key) || isInbox(key) || isProfile(key);

/** The start of a kept thread: what the post screen's first frame needs. */
export const THREAD_ROWS = 40;
/** The top of the inbox: enough to find a recent conversation offline, small enough to leave room for the rest. */
export const INBOX_ROWS = 20;

/** An infinite query's first page; any other data as it is. */
function firstPage(data: unknown): unknown {
  const d = data as { pages?: unknown[]; pageParams?: unknown[] } | null;
  return d && Array.isArray(d.pages) && Array.isArray(d.pageParams) ? { pages: d.pages.slice(0, 1), pageParams: d.pageParams.slice(0, 1) } : data;
}

/** A thread without the comments still on their way (negative ids: placeholders, never a server row). */
function withoutPlaceholders(rows: unknown): unknown {
  return Array.isArray(rows) ? rows.filter((r) => !(typeof r === "object" && r !== null && ((r as { id?: number }).id ?? 0) < 0)) : rows;
}

/** A kept query's data as the snapshot holds it. */
export function trimForDisk(key: Key, data: unknown): unknown {
  if (isThread(key)) return (withoutPlaceholders(data) as unknown[]).slice(0, THREAD_ROWS);
  if (isInbox(key)) return Array.isArray(data) ? data.slice(0, INBOX_ROWS) : data;
  return firstPage(data);
}
