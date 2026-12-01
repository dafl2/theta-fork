"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { components } from "@theta/api-client";
import { thetaApi, dataOf } from "@/lib/api/theta";
import { meKey, useMe } from "@/lib/hooks/useCurrentUser";
import { retryUnlessRefused } from "@/lib/hooks/queryRetry";

type Schemas = components["schemas"];
export type AdminUserLookup = Schemas["AdminUserLookup"];
export type AdminUserFeatures = Schemas["AdminUserFeatures"];
export type UserFeature = Schemas["UserFeature"];

/**
 * PER-USER EXPERIMENT GRANTS — `/admin/users/…` (site admins only, OSO-856).
 * The per-user twin of `useGroupFeatures`; its header says why every read is
 * `enabled` on `me.can.administerSite`.
 */
const featuresKey = (userId: number) => ["v1", "admin", "user-features", userId] as const;

/** A person by email or id, so the admin card can name who it is switching. */
export function useUserLookup(q: string) {
  const { data: me } = useMe();

  return useQuery({
    queryKey: ["v1", "admin", "user-lookup", q] as const,
    queryFn: async () =>
      dataOf<AdminUserLookup>(
        await thetaApi.http.GET("/admin/users/lookup", { params: { query: { q } } }),
      ),
    enabled: q.length > 0 && me?.can.administerSite === true,
    retry: retryUnlessRefused,
  });
}

export function useUserFeatures(userId: number | undefined) {
  const { data: me } = useMe();

  return useQuery({
    queryKey: featuresKey(userId ?? 0),
    queryFn: async () =>
      dataOf<AdminUserFeatures>(
        await thetaApi.http.GET("/admin/users/{id}/features", {
          params: { path: { id: userId! } },
        }),
      ),
    enabled: userId !== undefined && me?.can.administerSite === true,
    retry: retryUnlessRefused,
  });
}

/**
 * The response is the person's whole list, so it replaces the cache entry.
 * `/me` is invalidated too: an admin granting THEMSELVES an experiment should
 * see the settings nav change now, not on the next poll.
 */
export function useSetUserFeature(userId: number) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: { feature: UserFeature; enabled: boolean }) =>
      thetaApi.http
        .PUT("/admin/users/{id}/features/{feature}", {
          params: { path: { id: userId, feature: input.feature } },
          body: { enabled: input.enabled },
        })
        .then(dataOf<AdminUserFeatures>),
    onSuccess: (data) => {
      queryClient.setQueryData(featuresKey(userId), data);
      void queryClient.invalidateQueries({ queryKey: meKey });
    },
  });
}
