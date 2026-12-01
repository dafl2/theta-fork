import { attendeeCountLabel, interestedCountLabel } from "../../../next-app/lib/counts";
import { THETA_TIME_ZONE, zonedDate } from "../../../next-app/lib/dates";
import { translate, type Locale } from "../i18n/core";
import events from "../i18n/messages/events";
import type { EventDoc } from "./api";

/**
 * An event's times as the app writes them, in Theta's zone (the event
 * discussion's "fredag d. 3. oktober 2026 kl. 17:00"). Pure: pinned by
 * scripts/check-group-tabs.cjs, which calls these without a locale — Danish.
 */

/** "fredag d. 3. oktober 2026 kl. 17:00 – 19:00": the web's line too, so it lives there. */
export { eventWhen } from "../../../next-app/lib/dates";

/** The card's calendar leaf: "OKT" over "3". */
export function monthBadge(startsAt: string, locale: Locale = "da"): { month: string; day: number } {
  const { month, day } = zonedDate(startsAt, THETA_TIME_ZONE);
  return { month: translate(events, locale).monthShort(month), day };
}

/** The web's EventCard fades an event whose START has passed. */
export const isPast = (startsAt: string, now = Date.now()) => new Date(startsAt).getTime() < now;

/** One line of counts: who is coming, and how many posts the discussion has (not their comments). */
export function countsLine(e: Pick<EventDoc, "rsvpSummary" | "postCount">, locale: Locale = "da"): string {
  const t = translate(events, locale);
  const { goingCount: going, interestedCount: interested } = e.rsvpSummary;
  const parts = [going > 0 && attendeeCountLabel(going, locale), interested > 0 && interestedCountLabel(interested, locale)].filter(Boolean) as string[];
  if (parts.length === 0) parts.push(t.noSignUpsYet);
  if (e.postCount > 0) parts.push(t.posts(e.postCount));
  return parts.join(" · ");
}
