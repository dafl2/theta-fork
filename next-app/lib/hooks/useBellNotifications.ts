"use client";

import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  bellUnreadKey,
  notificationsKey,
  notificationsOf,
  useNotifications,
  type Notification,
} from "./useNotifications";
import { useTrimPagesOnClose } from "./useTrimPagesOnClose";

type Id = Notification["id"];
/** true: the row sits with the unread rows at the top. */
type Places = ReadonlyMap<Id, boolean>;

const NO_PLACES: Places = new Map();

/**
 * The unread list's rows the full list does not hold yet. A collapsed row is
 * grouped from its unread members alone under `?unreadOnly=true`, so the same
 * row can carry a different id in the two lists: they are matched on members.
 */
function extraUnread(all: Notification[], unread: Notification[]): Notification[] {
  const members = new Set<Id>(all.flatMap((n) => [n.id, ...n.groupedIds]));
  return unread.filter((n) => !members.has(n.id) && !n.groupedIds.some((id) => members.has(id)));
}

/**
 * UNREAD ROWS FIRST, THEN THE REST, EACH NEWEST FIRST.
 *
 * A row is placed when the open dropdown first shows it, and stays there
 * until it closes: reading a row from its ⋯, or "Marker alle som læst", does
 * not pull the list out from under the pointer. Unplaced, a row goes by
 * whether it is read.
 *
 * The unread list's own rows go after the full list's unread ones: anything
 * the full list does not hold is older than every row it does.
 */
export function unreadFirst(all: Notification[], unread: Notification[], places: Places) {
  const isTop = (n: Notification) => places.get(n.id) ?? !n.isRead;
  return {
    top: [...all, ...extraUnread(all, unread)].filter(isTop),
    rest: all.filter((n) => !isTop(n)),
  };
}

/** Places the rows not placed yet; null when there are none. */
export function placeNew(all: Notification[], unread: Notification[], places: Places): Places | null {
  const fresh = [...all, ...extraUnread(all, unread)].filter((n) => !places.has(n.id));
  if (fresh.length === 0) return null;
  const next = new Map(places);
  for (const n of fresh) next.set(n.id, !n.isRead);
  return next;
}

/**
 * THE BELL DROPDOWN'S LIST: UNREAD FIRST.
 *
 * The full list is by time and pages, so an older unread row used to sit
 * below the fold while the heading said it was there. Open, the dropdown also
 * reads `?unreadOnly=true` and draws those rows first; the read rows follow
 * once every unread one is drawn, so nothing is inserted above them later.
 * Closed, that list is dropped: the next open starts from the server again,
 * and the bell does not poll it in the background.
 */
export function useBellNotifications({
  signedIn,
  open,
  unreadCount,
}: {
  signedIn: boolean;
  open: boolean;
  unreadCount: number;
}) {
  const queryClient = useQueryClient();
  const allQuery = useNotifications({ enabled: signedIn });
  const unreadQuery = useNotifications({ enabled: signedIn && open, unreadOnly: true, queryKey: bellUnreadKey });
  const all = notificationsOf(allQuery.data);
  const unread = open ? notificationsOf(unreadQuery.data) : [];

  // Closed, the bell gives back the pages it loaded, so /notifikationer keeps polling.
  useTrimPagesOnClose(open, notificationsKey);
  useEffect(() => {
    if (!open) return;
    return () => {
      void queryClient.cancelQueries({ queryKey: bellUnreadKey, exact: true });
      queryClient.removeQueries({ queryKey: bellUnreadKey, exact: true });
    };
  }, [open, queryClient]);

  // Kept from render to render while open; forgotten on close.
  const [places, setPlaces] = useState<Places>(NO_PLACES);
  if (!open && places.size > 0) setPlaces(NO_PLACES);
  const next = open ? placeNew(all, unread, places) : null;
  if (next) setPlaces(next);
  const { top, rest } = unreadFirst(all, unread, next ?? places);

  // The badge counts rows, so when the full list already holds that many
  // unread rows the unread list has nothing to add and the rest need not wait.
  const unreadDone =
    !unreadQuery.hasNextPage && (!unreadQuery.isLoading || all.filter((n) => !n.isRead).length >= unreadCount);

  return {
    rows: unreadDone ? [...top, ...rest] : top,
    /** Still finding unread rows: say so rather than "no notifications". */
    waiting: !unreadDone,
    hasMore: unreadQuery.hasNextPage || (unreadDone && allQuery.hasNextPage),
    fetchingMore: unreadQuery.isFetchingNextPage || allQuery.isFetchingNextPage,
    fetchMore: () => (unreadQuery.hasNextPage ? unreadQuery.fetchNextPage() : allQuery.fetchNextPage()),
  };
}
