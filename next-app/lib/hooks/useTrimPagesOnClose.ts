"use client";

import { useEffect } from "react";
import { useQueryClient, type InfiniteData, type QueryKey } from "@tanstack/react-query";

/**
 * A HEADER DROPDOWN GIVES BACK THE PAGES IT LOADED (OSO-1448).
 *
 * The bell and the Beskeder dropdown share their list's cache with
 * /notifikationer and /beskeder, and those lists stop polling once the cache
 * holds more than one page. Scrolling a dropdown would otherwise freeze the
 * page behind it until the window was focused again, and every reopen would
 * re-read each loaded page in turn. So when `open` ends, the list is cut back
 * to as many pages as it held when it opened.
 */
export function useTrimPagesOnClose(open: boolean, queryKey: QueryKey) {
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!open) return;
    const keep = Math.max(1, queryClient.getQueryData<InfiniteData<unknown>>(queryKey)?.pages.length ?? 1);
    return () => {
      // A next page still loading would land after the cut and undo it. Its
      // cancel puts the cache back as it was before that fetch, at once.
      void queryClient.cancelQueries({ queryKey, exact: true });
      queryClient.setQueryData<InfiniteData<unknown>>(queryKey, (data) =>
        data && data.pages.length > keep
          ? { pages: data.pages.slice(0, keep), pageParams: data.pageParams.slice(0, keep) }
          : data,
      );
    };
    // `queryKey` is a module constant at both call sites, so this runs on `open` alone.
  }, [open, queryClient, queryKey]);
}
