"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { fetchConnectedApps, revokeConnectedApp } from "@/lib/api/connectedApps";
import { retryUnlessRefused } from "@/lib/hooks/queryRetry";

/** Contracts §4. See `lib/api/connectedApps.ts`. */
export const CONNECTED_APPS_KEY = ["v1", "me", "connected-apps"] as const;

/**
 * The apps the viewer has let in. `null` when the instance has the feature
 * off (the route is a 404) — the one switch the settings menu and page need.
 */
export function useConnectedApps({ enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: CONNECTED_APPS_KEY,
    queryFn: async () => {
      try {
        return await fetchConnectedApps();
      } catch (err) {
        if ((err as { status?: number }).status === 404) return null;
        throw err;
      }
    },
    enabled,
    retry: retryUnlessRefused,
    staleTime: 5 * 60 * 1000,
  });
}

export function useRevokeConnectedApp() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: revokeConnectedApp,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: CONNECTED_APPS_KEY }),
  });
}
