"use client";

import { useQuery } from "@tanstack/react-query";
import { getPostParticipants } from "@/lib/api/posts";
import { retryUnlessRefused } from "@/lib/hooks/queryRetry";
import { seedDraft } from "@/lib/hooks/useDraft";

/**
 * A post's "Skriv til deltagerne" (OSO-1047): who to write to, and the
 * conversation that already has exactly them. `null` asks nothing.
 *
 * A CONVERSATION THEY ALREADY HAVE is opened instead, with the post's link put
 * in ITS draft here, unless something is already written there. Here and not
 * in an effect: the composer is a child and hydrates its draft before its
 * parent's effects run. A new conversation shows the post as a card over its
 * composer instead, and adds the link when it sends (OSO-1310).
 *
 * NEVER FROM CACHE: `conversationId` goes stale the moment the conversation is
 * started, and coming back to the post would then offer a second one.
 */
export function usePostParticipants(postId: number | null) {
  return useQuery({
    queryKey: ["v1", "post-participants", postId],
    queryFn: async () => {
      const answer = await getPostParticipants(postId!);
      if (answer.conversationId != null) {
        seedDraft(`message:${answer.conversationId}`, `${window.location.origin}/opslag/${postId}`);
      }
      return answer;
    },
    enabled: postId != null,
    staleTime: 0,
    gcTime: 0,
    retry: retryUnlessRefused,
  });
}
