"use client";

import { use } from "react";
import { TaskPage } from "@/components/TaskPage";
import { ConversationDetailsContent } from "../../ConversationDetails";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/dms";

/**
 * OM SAMTALEN ON A PHONE (OSO-1532): who is in the conversation and the groups
 * you share, as a page of its own where a dialog stood over the thread. The
 * same content as the dialog and the computer's details pane.
 */
export default function ConversationAboutPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const t = useT(m);
  const conversationId = /^\d+$/.test(id) ? Number(id) : null;
  return (
    <TaskPage title={t.aboutConversation} back={{ href: "/beskeder", label: t.heading }}>
      {conversationId != null && <ConversationDetailsContent conversationId={conversationId} />}
    </TaskPage>
  );
}
