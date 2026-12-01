"use client";

import { useQuery } from "@tanstack/react-query";
import { fetchAccountDeletionPreview } from "@/lib/api/session";
import { retryUnlessRefused } from "@/lib/hooks/queryRetry";

/**
 * `GET /me/deletion-preview` — the counts and the blocking groups the "Slet
 * konto" dialog warns with (OSO-692). Read fresh every time the dialog opens:
 * the answer is about to be acted on.
 */
export function useAccountDeletionPreview() {
  return useQuery({
    queryKey: ["v1", "me", "deletion-preview"],
    queryFn: fetchAccountDeletionPreview,
    staleTime: 0,
    gcTime: 0,
    retry: retryUnlessRefused,
  });
}
