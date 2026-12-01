import { useQueryClient, type QueryKey } from "@tanstack/react-query";
import { useState } from "react";
import type { FeedSort } from "../../../next-app/lib/feedSort";

/**
 * A FEED'S ORDER, as the feed and a group's posts both switch it (the web's
 * sort menu). Another order is cut to its first page and read again, and
 * `waiting` holds its list behind the loader until that read lands or fails:
 * an earlier visit's copy shown first would reorder under the reader.
 * Nothing is removed, so the newest order stays in the cold-start snapshot.
 */
export function useOrder(keyOf: (sort: FeedSort) => QueryKey) {
  const qc = useQueryClient();
  const [sort, setSort] = useState<FeedSort>("newest");
  const [switchedAt, setSwitchedAt] = useState(0);
  const choose = (next: FeedSort) => {
    const key = keyOf(next);
    const at = Date.now();
    // The trim keeps the copy's own time, so it does not count as the fresh read `waiting` holds out for.
    qc.setQueryData<{ pages: unknown[]; pageParams: unknown[] }>(key, (d) => d && { pages: d.pages.slice(0, 1), pageParams: d.pageParams.slice(0, 1) }, { updatedAt: qc.getQueryState(key)?.dataUpdatedAt });
    // Stale, so the list reads it again as it takes the key.
    void qc.invalidateQueries({ queryKey: key, exact: true, refetchType: "none" });
    setSwitchedAt(at);
    setSort(next);
  };
  // Offline the read is paused and may never come: the kept copy then, not a loader without end.
  const waiting = (q: { dataUpdatedAt: number; errorUpdatedAt: number; fetchStatus: string }) =>
    switchedAt > 0 && q.dataUpdatedAt < switchedAt && q.errorUpdatedAt < switchedAt && q.fetchStatus !== "paused";
  return { sort, choose, waiting };
}
