import { useInfiniteQuery, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef } from "react";
import { AppState } from "react-native";

import { isSignedOut, useApi } from "../dm/hooks";
import { useT } from "../i18n";
import m from "../i18n/messages/groups";
import { useToast } from "../ui/Toast";
import type { Group, GroupSort } from "./api";
import { publicParam } from "./publicOnly";

export const myGroupsKey = ["groups", "mine"] as const;

let refreshedAt = 0;
/**
 * A seen post leaves its group's unread count (OSO-1049), so Mine grupper is
 * read again — only when a cached group shows a count to drop, and at most
 * every 30 s: read marks flush every ~2 s while the feed scrolls.
 */
export function refreshUnreadGroups(qc: QueryClient) {
  if (Date.now() - refreshedAt < 30_000) return;
  // Mine grupper's, and Følger's (OSO-1524): a followed group's posts are read in the feed too.
  const counted = (key: readonly unknown[]) => qc.getQueryData<Group[]>(key)?.some((g) => g.unreadCount > 0) ?? false;
  const mine = counted(myGroupsKey);
  const followed = counted(followedGroupsKey);
  if (!mine && !followed) return;
  refreshedAt = Date.now();
  if (mine) void qc.invalidateQueries({ queryKey: myGroupsKey });
  if (followed) void qc.invalidateQueries({ queryKey: followedGroupsKey });
}

/** Mine grupper's counts, and the followed groups' under Følger (OSO-1524): the marker moves for both. */
function refreshCounts(qc: QueryClient) {
  void qc.invalidateQueries({ queryKey: myGroupsKey, exact: true });
  void qc.invalidateQueries({ queryKey: followedGroupsKey, exact: true });
}

/**
 * Mine grupper's unread counts, kept live while signed in (the web's `useMe`
 * does the same): read again when `/me`'s `groupActivity` moves — somebody
 * posted in one of your groups — and when the app comes to the front, where a
 * post read on another device may have taken a count down. `exact`: not the
 * directory or a group's own reads.
 */
export function useLiveGroupCounts(groupActivity: string | null | undefined, signedIn: boolean) {
  const qc = useQueryClient();
  const before = useRef(groupActivity);
  useEffect(() => {
    const was = before.current;
    before.current = groupActivity;
    if (signedIn && was !== undefined && was !== groupActivity) refreshCounts(qc);
  }, [qc, groupActivity, signedIn]);
  useEffect(() => {
    if (!signedIn) return;
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "active") refreshCounts(qc);
    });
    return () => sub.remove();
  }, [qc, signedIn]);
}

/**
 * Your groups, every page of them, in YOUR order — the one you give them here
 * and in the web's side menu (`sort=personal`, `menu_position`); until you
 * first move one, favourites first, then the order you joined them in.
 */
export function useMyGroups({ enabled = true }: { enabled?: boolean } = {}) {
  const api = useApi();
  return useQuery({ ...myGroupsQuery(api), enabled });
}

/**
 * One of your groups' cover, from Mine grupper — for the post screen's bar title.
 * `undefined` until the list has answered, `null` for a group without one.
 * A card mounting as the feed scrolls does not read the list again (it is
 * read where it is shown, and by the pull), and a change elsewhere in the
 * list — an unread count — redraws only the tabs whose cover changed.
 */
export function useMyGroupCover(groupId: number) {
  const api = useApi();
  const query = useQuery({
    ...myGroupsQuery(api),
    // A stable `select`, so a tab redraws only when its own cover changes.
    // Its square (OSO-1429), or the whole cover from a server that has none yet.
    select: useCallback((all: Group[]) => {
      const g = all.find((one) => one.id === groupId);
      return g?.coverSquareUrl2x ?? g?.coverImageUrl ?? null;
    }, [groupId]),
    refetchOnMount: false,
  });
  // Not being read — offline with no list kept (it is not in the cold-start
  // snapshot), or not asked for — : the initials, not an empty square for the whole visit.
  if (query.isPending) return query.fetchStatus === "fetching" ? undefined : null;
  return query.data ?? null;
}

/**
 * THE GROUPS YOU ARE INVITED TO (OSO-1511, the web's `useMyInvitations`):
 * `GET /groups?member=invited`, drawn under Mine grupper with Accepter and
 * Afvis. One page: nobody holds a hundred open invitations. Under
 * `["groups"]`, so whatever re-reads the group lists re-reads this too.
 */
export function useMyInvitations() {
  const api = useApi();
  return useQuery({
    queryKey: ["groups", "invited"],
    queryFn: async () => (await api.groups({ member: "invited", limit: 100 })).data,
    staleTime: 30_000,
    retry: (n: number, e: unknown) => !isSignedOut(e) && n < 2,
  });
}

/**
 * THE GROUPS YOU FOLLOW (OSO-1524, the web's `useFollowedGroups`):
 * `GET /groups?member=following`, drawn under Mine grupper as Følger, each
 * with its own unread count that no badge or total adds up. Under
 * `["groups"]`, so a join or a follow re-reads it.
 */
export const followedGroupsKey = ["groups", "following"] as const;
export function useFollowedGroups() {
  const api = useApi();
  return useQuery(followedGroupsQuery(api));
}

function followedGroupsQuery(api: ReturnType<typeof useApi>) {
  return {
    queryKey: followedGroupsKey,
    queryFn: async () => (await api.groups({ member: "following", limit: 100 })).data,
    staleTime: 30_000,
    retry: (n: number, e: unknown) => !isSignedOut(e) && n < 2,
  };
}

/**
 * One followed group, for a home-feed card's group tab: its "Følger" mark.
 * `null` when not followed, or the
 * list is not in yet.
 */
export function useFollowedGroup(groupId: number): Group | null {
  const api = useApi();
  const { data } = useQuery({
    ...followedGroupsQuery(api),
    select: useCallback((all: Group[]) => all.find((g) => g.id === groupId) ?? null, [groupId]),
    refetchOnMount: false,
  });
  return data ?? null;
}

/** Mine grupper's one query, for every hook that reads it. */
function myGroupsQuery(api: ReturnType<typeof useApi>) {
  return {
    queryKey: myGroupsKey,
    queryFn: async () => {
      const all: Group[] = [];
      let cursor: string | undefined;
      // 100 a page; 20 pages is a ceiling nobody reaches.
      for (let n = 0; n < 20; n++) {
        const res = await api.groups({ member: "me", sort: "personal", limit: 100, cursor });
        all.push(...res.data);
        cursor = res.page?.hasMore ? (res.page.nextCursor ?? undefined) : undefined;
        if (!cursor) break;
      }
      return all;
    },
    // A quick back-and-forth does not walk every page again; the pull does.
    staleTime: 30_000,
    retry: (n: number, e: unknown) => !isSignedOut(e) && n < 2,
  };
}

/**
 * The directory (`/grupper`): one server-side search and sort, cursor-paged.
 * `publicOnly` is Kun offentlige (OSO-1430).
 */
export function useDirectory(q: string, sort: GroupSort, publicOnly = false, enabled = true) {
  const api = useApi();
  return useInfiniteQuery({
    enabled,
    queryKey: ["groups", "directory", q, sort, publicOnly],
    initialPageParam: "",
    queryFn: async ({ pageParam }) => {
      const res = await api.groups({ q: q || undefined, sort, ...publicParam(publicOnly), cursor: pageParam || undefined });
      return { rows: res.data, next: res.page?.hasMore ? (res.page.nextCursor ?? null) : null };
    },
    getNextPageParam: (last) => last.next ?? undefined,
    retry: (n, e) => !isSignedOut(e) && n < 2,
  });
}

/**
 * Nærmest: the groups near the viewer's profile area. Theta never sends the
 * device's position. `publicOnly` is Kun offentlige (OSO-1430).
 */
export function useNearGroups(enabled = true, publicOnly = false) {
  const api = useApi();
  return useQuery({
    enabled,
    queryKey: ["groups", "near", publicOnly],
    queryFn: async () => (await api.nearGroups(publicOnly)).data,
    retry: (n, e) => !isSignedOut(e) && n < 2,
  });
}

/**
 * HOW MANY GROUPS A SEARCH FINDS, and how many of them have no place — the
 * web's count beside Gitter / Kort (`GroupCount`): `GET /group-count`, one
 * request, cached on the server for a minute. The old number stays while a new
 * search is counted.
 */
export function useGroupCount(q: string, publicOnly = false) {
  const api = useApi();
  return useQuery({
    queryKey: ["groups", "count", q, publicOnly],
    queryFn: async () => {
      const { data } = await api.groupCount({ ...(q ? { q } : {}), ...publicParam(publicOnly) });
      return { total: data.total, unplaced: data.withoutLocation };
    },
    placeholderData: (previous) => previous,
    staleTime: 60_000,
    retry: (n, e) => !isSignedOut(e) && n < 2,
  });
}

/**
 * Saves of the order, one after another: each carries the whole list, so two
 * quick moves must reach the server in the order they were made, or the
 * older one would win (the web's `scope: "group-order"`).
 */
let orderSaves: Promise<unknown> = Promise.resolve();

/**
 * A new order for your groups (the web's useSaveGroupOrder): drawn at once,
 * saved with `PUT /me/group-order`. A failed save reads the order back from
 * the server — not the one from before it, which would also undo a later
 * move that has saved since.
 */
export function useSaveGroupOrder() {
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const tm = useT(m);
  return useCallback(
    (groupIds: number[]) => {
      const current = qc.getQueryData<Group[]>(myGroupsKey);
      if (!current) return Promise.resolve();
      const byId = new Map(current.map((g) => [g.id as number, g]));
      qc.setQueryData<Group[]>(myGroupsKey, groupIds.flatMap((id) => byId.get(id) ?? []));
      const save = orderSaves.then(() => api.setGroupOrder(groupIds)).catch(() => {
        toast(tm.orderNotSaved);
        return qc.invalidateQueries({ queryKey: myGroupsKey });
      });
      orderSaves = save;
      return save.then(() => undefined);
    },
    [api, qc, toast, tm],
  );
}
