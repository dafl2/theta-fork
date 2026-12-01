"use client";

import type { ReactNode } from "react";
import { useV1Groups, flatGroups, type GroupListSort } from "@/lib/hooks/useGroups";
import { useInfiniteScrollRef } from "@/lib/hooks/useInfiniteScrollRef";
import { GroupCard } from "./GroupCard";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/cGroup";
import { Loader, useLoadGate } from "@/components/ui/Loading";

/**
 * THE GRID HALF OF `/grupper`. The search and the sort are the page's — they
 * sit in its head card, above the results — so `q` arrives already debounced.
 */
export function GroupDiscovery({
  q,
  sort = "recommended",
  publicOnly = false,
  atEnd,
}: {
  q?: string;
  sort?: GroupListSort;
  /** Kun offentlige (OSO-1430): only the groups with public privacy. */
  publicOnly?: boolean;
  /** What stands at the list's end, ABOVE the loader of more: the page's to-the-top arrow, so the two never meet. */
  atEnd?: ReactNode;
} = {}) {
  const t = useT(m);
  const query = useV1Groups({ q: q || undefined, sort, publicOnly });
  const groups = flatGroups(query.data);
  const isLoading = query.isLoading;
  // The first list: under the page's head card, nothing for a second, then
  // the loader (2026-10-23). A new search or order after that is a new wait,
  // with its own second.
  const first = useLoadGate(!isLoading, { once: true });
  const gate = useLoadGate(!isLoading);
  const sentinelRef = useInfiniteScrollRef(
    query.hasNextPage,
    query.isFetchingNextPage,
    query.fetchNextPage,
  );

  if (!first.show) return <Loader />;

  return (
    <div className={first.fade ? "animate-arrive" : undefined}>
      {/* A new search or order: nothing for a second, then the loader, where the cards land. */}
      {!gate.show && <Loader />}
      <div className={`grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4${gate.fade ? " animate-arrive" : ""}`}>
        {gate.show && groups.map((group) => (
          <GroupCard key={group.id} group={group} headingLevel={2} />
        ))}
      </div>

      {/* CURSOR PAGING, not `?page=` (§1.3/D4). The old component asked for
          page one and stopped there — a "load more" was impossible because the
          response carried a page NUMBER and no way to ask for the next one
          under the same filters.

          THE SENTINEL, not the button that stood here (OSO-573). Every other
          paged list in this app — the home feed, a group's feed, the
          notifications page, the moderation queue — loads the next page when
          you reach the bottom, so a grid that stopped and waited for a click
          read as "that is all the groups there are". `useInfiniteScrollRef` is
          the shared observer the rest of them use. */}
      <div ref={sentinelRef} className="h-8" />
      {atEnd}
      {/* At the end of the list the reader is waiting already: the circle at once (Thea, 2026-10-27). */}
      {query.isFetchingNextPage && <Loader late fill={false} label={t.loadingMoreGroups} className="py-4" />}

      {groups.length === 0 && gate.show && (
        <div className="text-center text-subtle-foreground text-sm py-12">
          {t.noGroupsFound}
        </div>
      )}
    </div>
  );
}
