"use client";

import { StepBackLink } from "./BackLink";
import { moderationQueueHref, type ModerationReturn } from "@/lib/moderationReturn";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/cModeration";

/**
 * "< Tilbage til Indhold & moderering" — the back link on a post opened from
 * the moderation queue's "Vis i kontekst" (see `lib/moderationReturn.ts`).
 *
 * A plain click from the queue is a real step BACK, so the queue comes back
 * where the moderator left it; arriving any other way (a reload, a new tab)
 * the link goes to the same queue and tab by address.
 */
export function BackToModeration({ ret }: { ret: ModerationReturn }) {
  const t = useT(m);
  return <StepBackLink href={moderationQueueHref(ret)}>{t.backToModeration}</StepBackLink>;
}
