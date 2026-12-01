"use client";

import { useParams } from "next/navigation";
import { useTitle } from "@/lib/hooks/useTitle";
import { useConversation } from "@/lib/hooks/useConversation";
import { useLocale, useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/dms";
import { conversationTitle } from "../../participants";

/**
 * A conversation by URL — drawn by the layout, with it open: a deep link (a
 * push notification, a bookmark, the mobile inbox) lands in the same
 * three-pane layout as /beskeder rather than a detached page.
 *
 * The tab says who the conversation is with, as the inbox does (OSO-1339) —
 * from the same document the thread reads, so no request of its own.
 */
export default function ConversationPage() {
  const { id } = useParams<{ id: string }>();
  const t = useT(m);
  const locale = useLocale();
  const { data: conversation } = useConversation(Number(id));
  useTitle(
    conversation
      ? t.conversationWith(conversationTitle(conversation, { locale }))
      : t.conversationTitle,
  );
  return null;
}
