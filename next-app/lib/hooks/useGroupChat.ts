"use client";

import { isMuted } from "@/lib/conversationMute";
import { opensElsewhere } from "@/lib/opensElsewhere";
import type { MouseEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { components, Group } from "@theta/api-client";
import { useChatDock } from "@/components/ChatDock";
import { dataOf, thetaApi } from "@/lib/api/theta";
import { useConversation } from "./useConversation";
import { groupDocumentKey } from "./useGroupPage";
import { conversationsKey } from "./useConversations";
import { retryUnlessRefused } from "./queryRetry";

/**
 * A GROUP'S OWN CHAT (OSO-1016): one conversation per group, every active
 * member seated. Any group's admin turns it on (Gruppechat), and may delete it
 * again (OSO-1693). Seeding it from Messenger is an experiment (experiments/messenger-import).
 */
export type GroupChat = components["schemas"]["GroupChat"];

export const groupChatKey = (ref: string) => ["v1", "group", ref, "chat"] as const;

/** The chat's conversation id when it exists and the viewer has a seat, and whether they may turn it on. */
export function useGroupChat(ref: string, enabled = true) {
  return useQuery({
    queryKey: groupChatKey(ref),
    queryFn: () =>
      thetaApi.http.GET("/groups/{ref}/chat", { params: { path: { ref } } }).then(dataOf<GroupChat>),
    enabled: enabled && ref.length > 0,
    retry: retryUnlessRefused,
    staleTime: 5 * 60 * 1000,
  });
}

/** Turn the chat on. Idempotent. */
export function useCreateGroupChat(ref: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () =>
      thetaApi.http.PUT("/groups/{ref}/chat", { params: { path: { ref } } }).then(dataOf<GroupChat>),
    onSuccess: (chat) => {
      queryClient.setQueryData(groupChatKey(ref), chat);
      // The inbox has a new conversation in it.
      void queryClient.invalidateQueries({ queryKey: conversationsKey });
    },
  });
}

/**
 * The chat with its message count (`?count=true`), asked for when an admin
 * presses delete (OSO-1693): what the warning rests on. Not cached: the Chat
 * tab's read stays a lookup.
 */
export function fetchGroupChatCount(ref: string): Promise<GroupChat> {
  return thetaApi.http
    .GET("/groups/{ref}/chat", { params: { path: { ref }, query: { count: "true" } } })
    .then(dataOf<GroupChat>);
}

/** Delete the chat and every message in it, for every member (OSO-1693). */
export function useDeleteGroupChat(ref: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () =>
      thetaApi.http.DELETE("/groups/{ref}/chat", { params: { path: { ref } } }).then(dataOf<GroupChat>),
    onSuccess: (chat) => {
      queryClient.setQueryData(groupChatKey(ref), chat);
      // The inbox has one conversation fewer, and the group's share switches went off.
      void queryClient.invalidateQueries({ queryKey: conversationsKey });
      void queryClient.invalidateQueries({ queryKey: groupDocumentKey(ref), exact: true });
    },
  });
}

/**
 * The group page's Chat tab, once the group has its chat: where it goes,
 * how many messages wait there, and what a click does — the pop-up in the
 * corner on a desktop, the page on a phone (`openConversation`, as the
 * messages menu opens one). A click with a modifier key stays the link's, so
 * a new tab still opens. A muted chat counts nothing, as in the header's badge.
 */
export function useGroupChatLink(
  group: Group,
): { href: string; unread: number; onClick: (e: MouseEvent) => void } | null {
  const member = group.viewerMembership?.status === "active";
  const { data } = useGroupChat(group.slug, member);
  const id = data?.conversationId ?? 0;
  const { data: conversation } = useConversation(id, { refetchMs: 60_000 });
  const { openConversation } = useChatDock();
  if (!id) return null;
  return {
    href: `/beskeder/${id}`,
    unread: conversation && !isMuted(conversation) ? conversation.unreadCount : 0,
    onClick: (e) => {
      if (opensElsewhere(e)) return;
      e.preventDefault();
      openConversation(id);
    },
  };
}
