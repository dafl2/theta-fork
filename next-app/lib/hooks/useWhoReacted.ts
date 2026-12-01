"use client";

import { useCallback } from "react";
import { useInfiniteQuery, type InfiniteData } from "@tanstack/react-query";
import type { Page, Reactor } from "@theta/api-client";
import { getReactors } from "@/lib/api/reactions";
import { getMessageReactors } from "@/lib/api/messages";
import { MAX_PAGE_LIMIT } from "@/lib/api/theta";
import { retryUnlessRefused } from "@/lib/hooks/queryRetry";

/** Whose reactions a pill counts: a post's or comment's (a comment is a post), or a message's. */
export type ReactionSource = { kind: "post"; id: number } | { kind: "message"; id: number };

/** Names per page of a post's list: a drawer or a card's worth, and more as it scrolls. */
const POST_PAGE = 50;

/**
 * A reader's own reaction never touches this: the list leaves them out (their
 * rows are drawn from the pills), so their write does not drop it and an open
 * list does not go back to loading under their finger. A message's is one
 * document for every tab (its route has no filter), so its key has no emoji.
 */
export function whoReactedKey(source: ReactionSource, emoji: string | null) {
  return ["v1", "who-reacted", source.kind, source.id, source.kind === "post" ? (emoji ?? "*") : "*"] as const;
}

/**
 * WHO REACTED — `emoji` for one pill's people, null for everyone — read a page
 * at a time as the list scrolls (`fetchNextPage`). A post's list is filtered
 * by the server. A message's route has no filter, and a message has few
 * reactions (its participants'), so it is read once, whole, and each tab
 * picks its own out of it.
 */
export function useWhoReacted(source: ReactionSource, emoji: string | null, enabled: boolean) {
  const mine = source.kind === "message" ? emoji : null;
  const select = useCallback(
    (data: InfiniteData<Page<Reactor>>) => {
      const all = data.pages.flatMap((p) => p.items);
      return mine ? all.filter((r) => r.emoji === mine) : all;
    },
    [mine],
  );
  return useInfiniteQuery({
    queryKey: whoReactedKey(source, emoji),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) =>
      source.kind === "post"
        ? getReactors(source.id, POST_PAGE, { cursor: pageParam, emoji })
        : getMessageReactors(source.id, { cursor: pageParam, limit: MAX_PAGE_LIMIT }),
    getNextPageParam: (last) => (last.hasMore ? last.nextCursor : undefined),
    select,
    enabled,
    staleTime: 30 * 1000,
    // Signed out a post's list is a 401 (OSO-695): asked once, not again.
    retry: retryUnlessRefused,
  });
}
