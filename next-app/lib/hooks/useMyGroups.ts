"use client";

import { useCallback } from "react";
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { paginate, type Group } from "@theta/api-client";
import { dataOf, thetaApi, pageOf } from "@/lib/api/theta";

import { FOLLOWED_GROUPS_KEY, MY_GROUPS_KEY } from "./myGroupsKey";
import { useMe } from "./useConversations";

export { MY_GROUPS_KEY };

let refreshedAt = 0;
/**
 * A seen post leaves its group's unread count (OSO-1049), so the list is read
 * again — only when a cached group shows a count to drop, and at most every
 * 30 s: read marks flush every ~2 s while a feed scrolls, and this list is
 * mounted on every page. The same for the groups under Følger (OSO-1524),
 * whose posts are in the feed too.
 */
export function refreshUnreadGroups(queryClient: QueryClient): void {
  if (Date.now() - refreshedAt < 30_000) return;
  const counted = (key: readonly unknown[]) => queryClient.getQueryData<Group[]>(key)?.some((g) => g.unreadCount > 0) ?? false;
  const mine = counted(MY_GROUPS_KEY);
  const followed = counted(FOLLOWED_GROUPS_KEY);
  if (!mine && !followed) return;
  refreshedAt = Date.now();
  if (mine) void queryClient.invalidateQueries({ queryKey: MY_GROUPS_KEY });
  if (followed) void queryClient.invalidateQueries({ queryKey: FOLLOWED_GROUPS_KEY });
}

/**
 * The viewer's own groups — `GET /groups?member=me&sort=personal`.
 *
 * NOT A ROUTE OF ITS OWN ANY MORE. `/theta/my-groups` was the same query with
 * a different URL; §2.14 folds it into the collection as a filter, which is
 * also why "my groups" and "all groups" can no longer disagree about what a
 * group document contains.
 *
 * THE ORDER IS THE SERVER'S (§1.4), and it is the VIEWER'S OWN: the order
 * they saved in the side menu (`useSaveGroupOrder`), then the groups they have
 * not placed — favourites first, then in the order they were joined, so a
 * newly joined group lands at the bottom. Nothing the viewer did not do moves
 * a group; it used to follow the latest post, which reshuffled the list under
 * the pointer. Re-sorting one page here would silently reorder a partial list.
 *
 * EVERY PAGE IS WALKED HERE, once, rather than by each of the five screens
 * that render a picker or a sidebar off this list. A person's memberships are
 * bounded by how many groups they joined, so this is one request for almost
 * everybody and the alternative — a `hasMore` each caller has to thread — is
 * five chances to stop at page one.
 */
/**
 * `enabled` EXISTS FOR THE SIGNED-OUT READER (OSO-580). `GET /groups?member=me`
 * is an authenticated read: called without a session it answers 401, once per
 * mount, forever. Every screen that has always been behind the session leaves
 * this alone and gets the default; the one caller that renders for a signed-out
 * visitor — the open invitation link — passes `!!me`.
 */
export function useMyGroups({
  enabled = true,
  refetchInterval,
}: { enabled?: boolean; refetchInterval?: number } = {}) {
  return useQuery({ ...myGroupsQuery, enabled, refetchInterval });
}

/**
 * One of the viewer's groups' cover, from the same list — for the group's
 * picture in a back link (`BackLink`). `undefined` until the list has answered, `null` for
 * a group without one. A change elsewhere in the list (an unread count)
 * redraws only the links whose cover changed. Signed in only, as every reader
 * of the list (`GET /groups?member=me` is a 401 without a session), and a link
 * coming into view does not read the list again: the side menu keeps it fresh.
 */
export function useMyGroupCover(groupId: number) {
  const me = useMe();
  const query = useQuery({
    ...myGroupsQuery,
    enabled: !me.isPending && !me.isError && me.data != null,
    refetchOnMount: false,
    // A stable `select`, so a tab redraws only when its own cover changes.
    select: useCallback((groups: Group[]) => {
      const g = groups.find((one) => one.id === groupId);
      // Its square (OSO-1429), or the whole cover from a server that has none yet.
      return g?.coverSquareUrl2x ?? g?.coverImageUrl ?? null;
    }, [groupId]),
  });
  // Waiting for /me or the list: the empty square, then the picture, with no initials in between.
  // Not being read (signed out, /me failed, offline) or failed: the initials, not a square for the whole visit.
  if (me.isLoading || query.isLoading) return undefined;
  return query.data ?? null;
}

/**
 * THE GROUPS THE VIEWER IS INVITED TO (OSO-1505) — `GET /groups?member=invited`,
 * an open invitation behind each. The side menu draws them under the viewer's
 * groups, with Accepter and Afvis. One page: nobody holds a hundred open
 * invitations. Under `["v1", "groups"]`, so a join or a leave re-reads it.
 */
export function useMyInvitations({ enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: ["v1", "groups", "invited"],
    queryFn: () =>
      thetaApi.http
        .GET("/groups", { params: { query: { member: "invited" as const, limit: 100 } } })
        .then(pageOf<Group>)
        .then((page) => page.items),
    enabled,
    staleTime: 5 * 60 * 1000,
  });
}

const myGroupsQuery = {
  /**
   * A KEY OF ITS OWN, deliberately not `groupsKey(...)`: this resolves to a
   * FLAT `Group[]` and `useV1Groups` resolves to react-query's
   * `InfiniteData`, so sharing a key would hand one hook the other's shape.
   * `invalidateGroup` drops both — it invalidates the `["v1","groups"]`
   * prefix.
   */
  queryKey: MY_GROUPS_KEY,
  queryFn: async () => {
    const groups: Group[] = [];
    for await (const group of paginate<Group>((cursor) =>
      thetaApi.http
        .GET("/groups", {
          params: {
            query: {
              member: "me" as const,
              sort: "personal" as const,
              limit: 100,
              ...(cursor ? { cursor } : {}),
            },
          },
        })
        .then(pageOf<Group>),
    )) {
      groups.push(group);
    }
    return groups;
  },
  staleTime: 5 * 60 * 1000,
};

/**
 * Save the viewer's own order of their groups — the WHOLE list, top first
 * (`PUT /me/group-order`), which `useMyGroups` then reads back.
 *
 * THE LIST MOVES AT ONCE, in the same frame as the drop: written to the cache
 * before the save starts, not in `onMutate`, which runs a tick later — that
 * tick showed the old order for a frame between letting go and the new one.
 * `onMutate` writes it again in case a refetch it had to cancel put the old
 * one back. A failed save reads the order back from the server rather than
 * putting back the one from before it: a later move may have saved since,
 * and the order from before would have undone it too.
 *
 * ONE SAVE AT A TIME (`scope`): each carries the whole order, so two moves in
 * quick succession must reach the server in the order they were made, or the
 * older one would win.
 */
export function useSaveGroupOrder() {
  const queryClient = useQueryClient();
  const reorder = (groupIds: Group["id"][]) => {
    const current = queryClient.getQueryData<Group[]>(MY_GROUPS_KEY);
    if (!current) return;
    const byId = new Map(current.map((g) => [g.id, g]));
    queryClient.setQueryData(
      MY_GROUPS_KEY,
      groupIds.flatMap((id) => byId.get(id) ?? []),
    );
  };
  const mutation = useMutation({
    scope: { id: "group-order" },
    mutationFn: ({ groupIds }: { groupIds: Group["id"][] }) =>
      thetaApi.http.PUT("/me/group-order", { body: { groupIds } }).then(dataOf<null>),
    onMutate: async ({ groupIds }) => {
      await queryClient.cancelQueries({ queryKey: MY_GROUPS_KEY });
      reorder(groupIds);
    },
    onError: () => queryClient.invalidateQueries({ queryKey: MY_GROUPS_KEY }),
  });
  return {
    mutate: (groupIds: Group["id"][]) => {
      reorder(groupIds);
      mutation.mutate({ groupIds });
    },
  };
}
