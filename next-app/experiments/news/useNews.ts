"use client";

import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { NewsItem, NewsPrefs, NewsSource } from "@theta/api-client";
import { thetaApi, dataOf, pageOf } from "@/lib/api/theta";

/**
 * THE NYHEDER TAB'S READS AND ITS ONE WRITE. Every one of these is mounted
 * only inside the tab (`NewsTab.tsx`), which is mounted only once the reader
 * has chosen it, so a reader who never opens it, or who has not opted in,
 * makes no news request at all.
 */

/**
 * One chip's articles, `GET /news?sources=…`, newest first and cursor-paged.
 *
 * `sourceIds` is never sent empty: the endpoint answers `?sources=` with an
 * empty page, but a client that dropped the empty parameter would ask for
 * "every source". The caller shows its empty state instead, and `enabled`
 * makes sure nothing is asked even if it forgets.
 *
 * NOT POLLED, and refetched at most every ten minutes (`staleTime`): the
 * ingest runs on a schedule, and re-reading under a reader would move the
 * cards they are looking at.
 */
export function useNewsList(sourceIds: string[]) {
  const sources = sourceIds.join(",");
  return useInfiniteQuery({
    enabled: sourceIds.length > 0,
    queryKey: ["v1", "news", sources],
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }) =>
      pageOf<NewsItem>(
        await thetaApi.http.GET("/news", {
          params: { query: { sources, limit: 20, ...(pageParam ? { cursor: pageParam } : {}) } },
        }),
      ),
    getNextPageParam: (last) => (last.hasMore ? last.nextCursor : undefined),
    staleTime: 10 * 60 * 1000,
  });
}

/**
 * The outlets the ingest polls: the settings dialog's list, and each card's
 * outlet name and kind (police or press).
 *
 * The source list is a const in the backend, so this endpoint is the client's
 * ONLY copy of it. Hard-coding a second list here is how a picker ends up
 * offering an outlet nobody is polling.
 */
export function useNewsSources() {
  return useQuery({
    queryKey: ["v1", "news-sources"],
    queryFn: async () =>
      pageOf<NewsSource>(
        await thetaApi.http.GET("/news/sources", { params: { query: { limit: 100 } } }),
      ).items,
    // It changes with a deploy, and the deploy reloads the app.
    staleTime: Infinity,
  });
}

const PREFS_KEY = ["v1", "news-prefs"] as const;

/** The reader's kommuner and muted outlets, and the chips the server made of them. */
export function useNewsPrefs() {
  return useQuery({
    queryKey: PREFS_KEY,
    queryFn: async () => dataOf<NewsPrefs>(await thetaApi.http.GET("/news/prefs")),
  });
}

type PrefsBody = Pick<NewsPrefs, "kommuner" | "mutedSourceIds">;

/**
 * Saves both lists whole (`PUT /news/prefs`) and takes the chips from the
 * answer: which kommuner merge into one chip is the server's table, not ours.
 *
 * THE BODY IS BUILT FROM THE FRESHEST PREFS, when the request goes out: the
 * caller passes an edit of the cached document, not a finished body, and the
 * saves queue up (`scope`), each starting after the last one's answer is in
 * the cache. So two quick "Færre fra" taps both count; built at tap time, the
 * second would have re-sent the list without the first. A tap can only
 * happen on a card, and cards render only once the prefs are cached.
 *
 * A read in flight is cancelled first (`onMutate`): a refetch on window focus
 * that answered after the PUT would put the old prefs back over the new.
 */
export function useSaveNewsPrefs() {
  const queryClient = useQueryClient();
  return useMutation({
    scope: { id: "news-prefs" },
    onMutate: () => queryClient.cancelQueries({ queryKey: PREFS_KEY }),
    mutationFn: async (edit: (current: NewsPrefs) => PrefsBody) => {
      const body = edit(queryClient.getQueryData<NewsPrefs>(PREFS_KEY)!);
      return dataOf<NewsPrefs>(await thetaApi.http.PUT("/news/prefs", { body }));
    },
    onSuccess: (prefs) => queryClient.setQueryData(PREFS_KEY, prefs),
  });
}
