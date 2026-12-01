"use client";

import type { ThreadComment } from "@/components/CommentItem";
import { NewArrivalsAnnouncer } from "@/components/NewArrivalsAnnouncer";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/cComments";
import { ownCommentIds } from "@/lib/ownComments";

/**
 * "2 nye kommentarer", for a screen reader on the post page (OSO-642): the
 * thread polls, and a comment from somebody else that lands while you read
 * is said (`NewArrivalsAnnouncer`).
 */
export function NewCommentsAnnouncer({
  comments,
  currentUserId,
}: {
  comments: ThreadComment[] | undefined;
  currentUserId: number | null;
}) {
  const t = useT(m);
  return (
    <NewArrivalsAnnouncer
      items={comments}
      // As Native's post screen: not your own, and not a removed comment's tombstone.
      counts={(c) => c.state !== "removed" && (currentUserId == null || c.author?.id !== currentUserId) && !ownCommentIds().has(c.id)}
      say={t.newCommentsArrived}
    />
  );
}
