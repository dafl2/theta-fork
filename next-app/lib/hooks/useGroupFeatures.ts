"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { components } from "@theta/api-client";
import { thetaApi, dataOf } from "@/lib/api/theta";
import { useMe } from "@/lib/hooks/useCurrentUser";
import { retryUnlessRefused } from "@/lib/hooks/queryRetry";

type Schemas = components["schemas"];
export type AdminGroupFeatures = Schemas["AdminGroupFeatures"];

/**
 * ============================================================================
 * PER-GROUP EXPERIMENT FLAGS — `/admin/groups/{ref}/features` (staff only)
 * ============================================================================
 *
 * The screen these back exists so that enabling an experiment for a group is
 * not "run an INSERT against production", which is what it was between the
 * gate landing and this.
 *
 * `enabled: me?.can.administerSite` for the same reason `useAdminStats` has it
 * (D11): the capability is the SAME predicate the route enforces, so consulting
 * it first is the rule rather than a second copy of it — and without it a
 * non-admin on a stale link spends a round trip earning a 403, twice, thanks
 * to the global retry.
 */
function key(ref: string) {
  return ["v1", "admin", "group-features", ref] as const;
}

export function useGroupFeatures(ref: string, enabled = true) {
  const { data: me } = useMe();

  return useQuery({
    queryKey: key(ref),
    queryFn: async () =>
      dataOf<AdminGroupFeatures>(
        await thetaApi.http.GET("/admin/groups/{ref}/features", {
          params: { path: { ref } },
        }),
      ),
    enabled: enabled && ref.length > 0 && me?.can.administerSite === true,
    retry: retryUnlessRefused,
  });
}

/**
 * The response IS the group's whole flag list, so the result replaces the
 * cache entry outright rather than being invalidated — there is no shape in
 * which a refetch could disagree with what the write just returned.
 */
export function useSetGroupFeature(ref: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: { feature: string; enabled: boolean }) =>
      thetaApi.http
        .PUT("/admin/groups/{ref}/features/{feature}", {
          params: { path: { ref, feature: input.feature } },
          body: { enabled: input.enabled },
        })
        .then(dataOf<AdminGroupFeatures>),
    onSuccess: (data) => queryClient.setQueryData(key(ref), data),
  });
}
