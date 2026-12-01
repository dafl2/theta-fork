"use client";

import { useTitle } from "@/lib/hooks/useTitle";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/dmsCompose";

/**
 * Ny besked (OSO-1310, OSO-1563), drawn by the layout in the inbox's middle
 * pane (`NewConversation`); this page only names the tab. The old "Send som
 * besked" address (`?del=`) never reaches it: next.config sends it on to
 * `/beskeder/send`.
 */
export default function NewConversationPage() {
  useTitle(useT(m).title);
  return null;
}
