"use client";

import { useTitle } from "@/lib/hooks/useTitle";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/dms";

/** The inbox — drawn by the layout, with no conversation open. */
export default function MessagesPage() {
  useTitle(useT(m).inboxTitle);
  return null;
}
