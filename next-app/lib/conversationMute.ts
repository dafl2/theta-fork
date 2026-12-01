import { INTL_TAG, type Locale } from "@/lib/i18n/core";
import { formatTime, zonedDate } from "@/lib/dates";
import { useLocale, useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/dmsMenu";

/**
 * "SLÅ LYD FRA" FOR A CONVERSATION (OSO-1640): the same four choices wherever
 * it is offered — the inbox row's ⋯, the header dropdown's, the thread's own
 * ⋯ and the app's swipe. A number is hours; `null` is until turned back on.
 */
export const MUTE_CHOICES = [1, 8, 24, null] as const;
export type MuteChoice = (typeof MUTE_CHOICES)[number];

/**
 * THE MUTE IN FORCE. The server answers `muted: false` once a timed mute has
 * ended, but an inbox polled with `?ifChanged=` is not re-sent at that moment
 * (no row changed), so a `mutedUntil` in the past counts as unmuted here.
 */
export function isMuted(
  c: { muted: boolean; mutedUntil?: string | null },
  now = Date.now(),
): boolean {
  return c.muted && (!c.mutedUntil || Date.parse(c.mutedUntil) > now);
}

/**
 * When a timed mute ends, for "Slå lyd til (slået fra til 14.30)": the time,
 * and the weekday too when it is not today. `null` for a mute with no end.
 */
export function mutedUntilParts(
  mutedUntil: string | null | undefined,
  locale: Locale,
  now = Date.now(),
): { time: string; weekday: string | null } | null {
  if (!mutedUntil) return null;
  const end = zonedDate(mutedUntil);
  const today = zonedDate(new Date(now).toISOString());
  const sameDay = end.year === today.year && end.month === today.month && end.day === today.day;
  return {
    time: formatTime(mutedUntil, locale),
    weekday: sameDay
      ? null
      : new Intl.DateTimeFormat(INTL_TAG[locale], { weekday: "long" }).format(new Date(mutedUntil)),
  };
}

/**
 * "Slå lyd til", and while a timed mute runs, when it ends: "Slå lyd til
 * (slået fra til 14.30)". `null` when the conversation is not muted. The
 * inbox row's ⋯ and the thread's.
 */
export function useUnmuteLabel(c: { muted: boolean; mutedUntil?: string | null }): string | null {
  const t = useT(m);
  const locale = useLocale();
  if (!isMuted(c)) return null;
  const parts = mutedUntilParts(c.mutedUntil, locale);
  return parts ? t.unmuteUntil(parts.time, parts.weekday) : t.unmute;
}
