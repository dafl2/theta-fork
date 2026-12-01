"use client";

import { useCallback } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Group } from "@theta/api-client";
import { pageOf, thetaApi, unwrapV1 } from "@/lib/api/theta";
import { invalidateGroupDocuments } from "./useGroupPage";
import { useMe } from "./useConversations";

import { FOLLOWED_GROUPS_KEY } from "./myGroupsKey";

export { FOLLOWED_GROUPS_KEY };

/**
 * FØLGER (OSO-1524): the public groups the viewer follows,
 * `GET /groups?member=following`. The side menu's section under Mine grupper,
 * each with its own unread count that no total or badge adds up, and the feed
 * card's "Følger". One page: nobody follows a hundred groups.
 */
function followedGroupsQueryFn(): Promise<Group[]> {
  return thetaApi.http
    .GET("/groups", { params: { query: { member: "following" as const, limit: 100 } } })
    .then(pageOf<Group>)
    .then((page) => page.items);
}

export function useFollowedGroups({ enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: FOLLOWED_GROUPS_KEY,
    queryFn: followedGroupsQueryFn,
    enabled,
    staleTime: 5 * 60 * 1000,
  });
}

/**
 * Følg gruppen / Stop med at følge. Afterwards the group's document (its
 * "Du følger"), the Følger list and the home feed are read again.
 */
export function useFollowGroup(ref: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (follow: boolean) => {
      const params = { params: { path: { ref } } };
      unwrapV1<null>(
        follow
          ? await thetaApi.http.PUT("/groups/{ref}/follow", params)
          : await thetaApi.http.DELETE("/groups/{ref}/follow", params),
      );
    },
    onSuccess: () => {
      invalidateGroupDocuments(queryClient);
      void queryClient.invalidateQueries({ queryKey: FOLLOWED_GROUPS_KEY });
      void queryClient.invalidateQueries({ queryKey: ["v1", "home-feed"] });
    },
  });
}

/** The follower opened the group: their own unread count under Følger starts again. */
export function useMarkFollowVisited(ref: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => {
      unwrapV1<null>(
        await thetaApi.http.PATCH("/groups/{ref}/follow", { params: { path: { ref } }, body: { hasVisited: true } }),
      );
    },
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: FOLLOWED_GROUPS_KEY }),
  });
}

/**
 * One followed group from the same list, for a home-feed card's group tab:
 * its "Følger" mark. `null` when
 * the viewer does not follow it, or the list is not in yet.
 */
export function useFollowedGroup(groupId: number): Group | null {
  const me = useMe();
  const { data } = useQuery({
    queryKey: FOLLOWED_GROUPS_KEY,
    queryFn: followedGroupsQueryFn,
    enabled: !me.isPending && !me.isError && me.data != null,
    staleTime: 5 * 60 * 1000,
    refetchOnMount: false,
    select: useCallback((groups: Group[]) => groups.find((g) => g.id === groupId) ?? null, [groupId]),
  });
  return data ?? null;
}
