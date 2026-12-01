"use client";

import type { UserSummary } from "@theta/api-client";
import { personNameIn } from "@/app/beskeder/participants";
import { useLocale, useT } from "@/lib/i18n/client";
import m from "./messages";

/**
 * Who wrote a message, or the message a reply quotes: its author's name — or,
 * for an imported message whose Messenger name nobody has claimed yet, that
 * name (OSO-1016). One spelling for the bubble, its lightbox, the reply bar
 * and the quote, which each used to say "Ukendt" on their own.
 */
export function useAuthorName(): (who: { author: UserSummary | null; importedAuthorName?: string | null }) => string {
  const t = useT(m);
  const personName = personNameIn(useLocale());
  return (who) =>
    who.author == null && who.importedAuthorName ? t.fromMessenger(who.importedAuthorName) : personName(who.author);
}
