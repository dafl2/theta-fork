"use client";

import { keepPreviousData, useQueries, useQuery } from "@tanstack/react-query";
import { conversationsWith } from "@/lib/api/messages";
import { thetaApi } from "@/lib/api/theta";
import { retryUnlessRefused } from "@/lib/hooks/queryRetry";

/**
 * "May I write to this person, and does the thread already exist?" —
 * `GET /users/{id}/messaging`, as one query under one key.
 *
 * Two surfaces ask it: the profile's "Send besked" button, which needs to know
 * WHERE the button goes (`useSendMessageById`), and `/beskeder/ny`, which
 * offers the existing thread instead of a composer once a single recipient is
 * picked. It sits here rather than beside its first caller so the second one
 * does not have to import the ChatDock to ask a question about a user.
 *
 * `userId: null` is "nobody is chosen yet". `enabled` is how a caller that
 * already holds the verdict — `UserProfile.can.message`, which is the same one
 * this route carries — keeps the request unsent.
 */
/**
 * The prefix every entry lives under.
 *
 * EXPORTED SO IT CAN BE INVALIDATED. This answer goes stale the moment a 1:1
 * is created, accepted, declined or left, and it is cached for a minute — so
 * without an invalidation, sending a first message and returning to "Ny
 * besked" within that minute served the pre-send `conversationId: null` and
 * offered to start the thread you had just started. Every write that can move
 * a 1:1 in or out of existence invalidates this whole prefix rather than one
 * user's entry, because the conversation-scoped writes know a conversation id
 * and not the other person's user id.
 */
export const userMessagingKey = ["v1", "user-messaging"] as const;

export function useUserMessaging(userId: number | null, enabled = true) {
  return useQuery({
    queryKey: [...userMessagingKey, userId],
    queryFn: () => thetaApi.userMessaging(userId!),
    enabled: enabled && userId != null,
    staleTime: 60 * 1000,
    // A 403 or a 404 here is a decision about this person, not a blip — and
    // `/beskeder/ny` holds its composer back until this settles, so a retried
    // refusal is a screen that stays empty for longer, twice over.
    retry: retryUnlessRefused,
  });
}

/**
 * The viewer's conversation with exactly these people — the same people have
 * one, as two people have one 1:1. "Ny besked" with several recipients goes to
 * the one they are in, or offers back the one they left, instead of a composer.
 * `GET /conversations/with`; a 1:1 is `useUserMessaging`, with the same two
 * fields. Under the same prefix, so a leave or a rejoin invalidates it too. The
 * previous answer stays on screen while the next recipient's is asked, so
 * adding a person does not blink the composer away.
 */
/**
 * `useUserMessaging` for several people at once (OSO-1576) — the same query
 * per person, so a 1:1's lookup and a group draft's warm each other. For
 * saying which of the people picked get the first message as a request; a
 * group conversation has at most 99 others, and a picker holds a few.
 */
export function useUsersMessaging(userIds: readonly number[]) {
  return useQueries({
    queries: userIds.map((userId) => ({
      queryKey: [...userMessagingKey, userId],
      queryFn: () => thetaApi.userMessaging(userId),
      staleTime: 60 * 1000,
      retry: retryUnlessRefused,
    })),
  });
}

export function useConversationsWith(userIds: number[]) {
  const key = [...userIds].sort((a, b) => a - b).join(",");
  return useQuery({
    queryKey: [...userMessagingKey, "with", key],
    queryFn: () => conversationsWith(key),
    enabled: userIds.length > 1,
    staleTime: 60 * 1000,
    placeholderData: keepPreviousData,
    retry: retryUnlessRefused,
  });
}
