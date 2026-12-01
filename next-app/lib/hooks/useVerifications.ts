"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  fetchMyVerifications,
  fetchVerificationProviders,
  removeVerification,
} from "@/lib/api/verifications";
import { retryUnlessRefused } from "@/lib/hooks/queryRetry";
import { MY_GROUPS_KEY } from "@/lib/hooks/useMyGroups";
import { invalidateGroupDocuments } from "@/lib/hooks/useGroupPage";

/** Contracts §6. See `lib/api/verifications.ts`. */
export const MY_VERIFICATIONS_KEY = ["v1", "me", "verifications"] as const;

/**
 * The configured providers. A 404 means the instance has none (the feature
 * is off): an empty list, so the callers' `providers.length > 0` is the one
 * switch the UI needs.
 */
export function useVerificationProviders() {
  return useQuery({
    queryKey: ["v1", "verification-providers"],
    queryFn: async () => {
      try {
        return await fetchVerificationProviders();
      } catch (err) {
        if ((err as { status?: number }).status === 404) return [];
        throw err;
      }
    },
    retry: retryUnlessRefused,
    staleTime: 10 * 60 * 1000,
  });
}

export function useMyVerifications({ enabled = true }: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: MY_VERIFICATIONS_KEY,
    queryFn: fetchMyVerifications,
    enabled,
    retry: retryUnlessRefused,
  });
}

/**
 * Removing one takes the person out of the groups it joined them to, so the
 * side menu's groups and every group page go stale with it.
 */
export function useRemoveVerification() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: removeVerification,
    onSuccess: async () => {
      invalidateGroupDocuments(queryClient);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: MY_VERIFICATIONS_KEY }),
        queryClient.invalidateQueries({ queryKey: MY_GROUPS_KEY }),
      ]);
    },
  });
}
