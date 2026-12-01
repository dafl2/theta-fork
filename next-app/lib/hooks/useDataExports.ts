"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { fetchDataExports, requestDataExport } from "@/lib/api/session";
import { retryUnlessRefused } from "@/lib/hooks/queryRetry";

const KEY = ["v1", "me", "data-exports"] as const;

/**
 * "Download dine data" (OSO-693): the member's recent exports, re-read every
 * few seconds while one is being built, so the row turns into a download
 * button without a reload. The mail is the real notice; this is for the
 * member who waits on the page.
 */
export function useDataExports() {
  return useQuery({
    queryKey: KEY,
    queryFn: fetchDataExports,
    retry: retryUnlessRefused,
    refetchInterval: (query) => (query.state.data?.[0]?.status === "pending" ? 5_000 : false),
  });
}

export function useRequestDataExport() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: requestDataExport,
    onSettled: () => queryClient.invalidateQueries({ queryKey: KEY }),
  });
}
