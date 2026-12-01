"use client";

import { useRef } from "react";
import { useQuery, useQueryClient, type InfiniteData } from "@tanstack/react-query";
import type { Page, PostCard } from "@theta/api-client";
import { thetaApi } from "@/lib/api/theta";
import { groupPostsKey } from "@/lib/hooks/useGroupPage";

type Pages = InfiniteData<Page<PostCard>, string | null>;

/**
 * The newest page folded into the loaded ones: posts already loaded take the
 * fresh copy (reactions, reply counts), new ones join the first page.
 *
 * If NONE of the head's unpinned posts is loaded and there are more behind
 * it, posts may be missing between the two — the channel then drops back to
 * the head alone (older pages load again on scrolling up) rather than show a
 * hole. At a 1 Hz poll that takes a page of posts inside one second.
 *
 * `refresh: false` only restores missing posts: a remembered head must not
 * overwrite a reaction spliced in since it was read. Nothing to change returns
 * `data` itself.
 */
export function spliceHead(data: Pages, head: Page<PostCard>, { refresh = true } = {}): Pages {
  const fresh = new Map(refresh ? head.items.map((p) => [p.id, p]) : []);
  const loaded = new Set(data.pages.flatMap((page) => page.items.map((p) => p.id)));
  const unpinned = head.items.filter((p) => !p.isPinned);
  if (head.hasMore && unpinned.length > 0 && unpinned.every((p) => !loaded.has(p.id))) {
    return { pages: [head], pageParams: [null] };
  }
  const added = head.items.filter((p) => !loaded.has(p.id));
  const stale = data.pages.some((page) => page.items.some((p) => (fresh.get(p.id) ?? p) !== p));
  if (added.length === 0 && !stale) return data;
  const pages = data.pages.map((page, i) => ({
    ...page,
    items: [...(i === 0 ? added : []), ...page.items.map((p) => fresh.get(p.id) ?? p)],
  }));
  return { ...data, pages };
}

/**
 * Keeps a channel live after older pages have loaded (OSO-855).
 *
 * `useV1GroupPosts` polls only while ONE page is loaded — refetching an
 * infinite query refetches every page, and on the group page somebody deep in
 * history is reading. A channel's newest post sits at the bottom of the same
 * screen, though, so here the first page alone is polled (conditionally, the
 * same `ifChanged` read) and spliced into the loaded pages.
 *
 * The splice happens in the `queryFn`, not an effect on its data: it then only
 * ever applies a page just read, never a cached one from before a pause. An
 * UNCHANGED answer splices the remembered head again: a `fetchNextPage` or a
 * full refetch in flight writes back the pages it started from, and would
 * otherwise drop a spliced post for good — the token already covers it.
 */
export function useLiveHead(slug: string, pagesLoaded: number) {
  const queryClient = useQueryClient();
  const seen = useRef<{ state: string; page: Page<PostCard> } | null>(null);

  useQuery({
    queryKey: ["channel-head", slug],
    queryFn: async () => {
      const previous = seen.current;
      const result = await thetaApi.groupPosts(slug, {
        sort: "newest",
        ...(previous ? { ifChanged: previous.state } : {}),
      });
      const head = result.unchanged ? previous?.page : result.data;
      if (!head) return null;
      if (!result.unchanged) seen.current = { state: result.state ?? "", page: head };
      // `undefined` leaves the feed alone — no `success` dispatch every tick.
      queryClient.setQueryData<Pages>([...groupPostsKey(slug), "newest"], (data) => {
        const next = data && spliceHead(data, head, { refresh: !result.unchanged });
        return next === data ? undefined : next;
      });
      return head;
    },
    enabled: slug.length > 0 && pagesLoaded > 1,
    refetchInterval: () =>
      typeof document !== "undefined" && document.visibilityState !== "hidden" ? 1_000 : false,
    refetchIntervalInBackground: false,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  });
}
