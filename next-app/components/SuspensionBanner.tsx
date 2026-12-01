"use client";

import type { Group } from "@theta/api-client";
import { formatShortDateTime, THETA_TIME_ZONE } from "@/lib/dates";
import { useLocale, useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/suspension";

/**
 * "Du er suspenderet fra at skrive i gruppen indtil …" — OSO-1105.
 *
 * Over every tab of the group, because a suspended member is still a member:
 * they read the feed, the events and the documents, and every place a composer
 * would have been is missing for this one reason. The moderator's reason is
 * deliberately not here — it is in the notification they got, and this banner
 * is on a page other people look over their shoulder at.
 */
export function SuspensionBanner({ group }: { group: Group }) {
  const t = useT(m);
  const locale = useLocale();
  const until = group.viewerMembership?.suspendedUntil;
  if (!until) return null;
  return (
    <div
      role="status"
      className="rounded-card border border-warning/30 bg-warning-muted px-4 py-3 text-sm text-warning-muted-foreground sm:px-6"
    >
      <p className="font-medium">{t.suspendedUntil(formatShortDateTime(until, locale, THETA_TIME_ZONE))}</p>
      <p className="mt-0.5">{t.canStillRead}</p>
    </div>
  );
}
