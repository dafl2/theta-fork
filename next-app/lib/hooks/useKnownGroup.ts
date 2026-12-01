"use client";

import { notifyManager, useQueryClient } from "@tanstack/react-query";
import { useCallback, useSyncExternalStore } from "react";
import type { Group } from "@theta/api-client";
import { knownGroup } from "./useGroupPage";

/**
 * A GROUP WE ALREADY KNOW, WITHOUT ASKING FOR IT: its own page's document from
 * an earlier visit, or its row in your groups (the side menu's list). For a
 * placeholder that should draw what is already certain — whether you
 * administer the group, which group it sits under — instead of guessing.
 * `null` when neither has it (a group you are not in, opened for the first
 * time, or a fresh page load).
 */
export function useKnownGroup(ref: string): Group | null {
  return knownGroup(useQueryClient(), ref);
}

/**
 * `useKnownGroup`, KEPT UP TO DATE: read again whenever the cache changes, so
 * it follows the group page's own document as it arrives and refreshes. It
 * never creates the group's query, which is the point — the header reads
 * the group for "Søg i {gruppe}" (OSO-1282), and a query it created first
 * would be seeded from the side menu's copy, and the group page's fresher
 * server document would then no longer be its starting point.
 *
 * The cache tells its listeners at once, also while another component is
 * drawing and makes a query of its own; reading again then would redraw the
 * header in the middle of that (React: "Cannot update a component while
 * rendering a different component"). So the news waits until that is done,
 * as react-query's own hooks do. Only the queries `knownGroup` reads can
 * change the answer: the group's own document and the lists of groups.
 */
export function useCachedGroup(ref: string): Group | null {
  const queryClient = useQueryClient();
  const subscribe = useCallback(
    (onChange: () => void) => {
      const notify = notifyManager.batchCalls(onChange);
      return queryClient.getQueryCache().subscribe(({ query }) => {
        const [scope, kind, id] = query.queryKey;
        if (scope === "v1" && (kind === "groups" || (kind === "group" && id === ref))) notify();
      });
    },
    [queryClient, ref],
  );
  return useSyncExternalStore(subscribe, () => (ref ? knownGroup(queryClient, ref) : null), () => null);
}
